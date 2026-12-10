import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  MessageCircle,
  Minus,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadInvoicePdf } from '../lib/pdf';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  allocatePayment,
  computeInvoiceTotals,
  formatCurrency,
  round2,
} from '../utils/calculations';
import type { Customer, Invoice, PaymentMethod, PaymentPart, Product } from '../types/smartstock';

interface CartLine {
  product: Product;
  quantity: number;
  discountAmount: number;
}

export function BillingPOSPage() {
  const { shop, settings } = useAuth();
  const { showToast } = useToast();

  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Cart & Billing state
  const [cart, setCart] = useState<CartLine[]>([]);
  const [billDiscount, setBillDiscount] = useState('0');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [amountReceivedInput, setAmountReceivedInput] = useState('');
  const [splitCash, setSplitCash] = useState('0');
  const [splitUpi, setSplitUpi] = useState('0');
  const [splitCard, setSplitCard] = useState('0');
  const [submitting, setSubmitting] = useState(false);

  // Quick Add Customer Modal
  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');

  // Completed Invoice Preview Modal
  const [completedInvoice, setCompletedInvoice] = useState<Invoice | null>(null);

  const loadPosData = useCallback(async () => {
    setLoading(true);
    try {
      const [prodRes, custRes] = await Promise.all([
        apiRequest<{ products: Product[] }>('/api/inventory/products?limit=200'),
        apiRequest<{ customers: Customer[] }>('/api/customers').catch(() => ({ customers: [] })),
      ]);
      setProducts(prodRes.products);
      setCustomers(custRes.customers);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load POS catalog.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadPosData();
  }, [loadPosData]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q)
    );
  }, [products, search]);

  const addToCart = (product: Product) => {
    if (product.availableQuantity <= 0) {
      showToast(`"${product.name}" is out of stock.`, 'error');
      return;
    }

    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === product.id);
      if (existing) {
        if (existing.quantity + 1 > product.availableQuantity) {
          showToast(`Only ${product.availableQuantity} units available for "${product.name}".`, 'error');
          return prev;
        }
        return prev.map((c) =>
          c.product.id === product.id ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [...prev, { product, quantity: 1, discountAmount: 0 }];
    });
  };

  const updateCartQty = (productId: string, nextQty: number) => {
    setCart((prev) => {
      const item = prev.find((c) => c.product.id === productId);
      if (!item) return prev;
      if (nextQty <= 0) return prev.filter((c) => c.product.id !== productId);
      if (nextQty > item.product.availableQuantity) {
        showToast(`Cannot bill above available stock (${item.product.availableQuantity}).`, 'error');
        return prev;
      }
      return prev.map((c) => (c.product.id === productId ? { ...c, quantity: nextQty } : c));
    });
  };

  const updateLineDiscount = (productId: string, disc: number) => {
    setCart((prev) =>
      prev.map((c) => (c.product.id === productId ? { ...c, discountAmount: Math.max(0, disc) } : c))
    );
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((c) => c.product.id !== productId));
  };

  const totals = useMemo(() => {
    return computeInvoiceTotals(
      cart.map((c) => ({
        productId: c.product.id,
        quantity: c.quantity,
        unitPrice: c.product.sellingPrice,
        costPrice: c.product.purchasePrice,
        discountAmount: c.discountAmount,
        gstRate: c.product.gstRate,
      })),
      Number(billDiscount || 0),
      settings?.gstEnabled ?? true
    );
  }, [cart, billDiscount, settings?.gstEnabled]);

  const splitParts: PaymentPart[] = useMemo(() => {
    const parts: PaymentPart[] = [];
    if (Number(splitCash) > 0) parts.push({ method: 'Cash', amount: Number(splitCash) });
    if (Number(splitUpi) > 0) parts.push({ method: 'UPI', amount: Number(splitUpi) });
    if (Number(splitCard) > 0) parts.push({ method: 'Card', amount: Number(splitCard) });
    return parts;
  }, [splitCash, splitUpi, splitCard]);

  const paymentPreview = useMemo(() => {
    const rawRec = amountReceivedInput === '' ? totals.grandTotal : Number(amountReceivedInput);
    return allocatePayment(totals.grandTotal, paymentMethod, rawRec, splitParts);
  }, [totals.grandTotal, paymentMethod, amountReceivedInput, splitParts]);

  const handleConfirmBill = async () => {
    if (cart.length === 0) {
      showToast('Add at least one product to the cart.', 'error');
      return;
    }
    if (paymentPreview.pendingBalance > 0.01 && !selectedCustomerId) {
      showToast('Select a customer account to record a pending credit balance.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const idempotencyKey = `pos_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await apiRequest<{ invoice: Invoice }>('/api/invoices', {
        method: 'POST',
        body: JSON.stringify({
          items: cart.map((c) => ({
            productId: c.product.id,
            quantity: c.quantity,
            discountAmount: c.discountAmount,
            unitPrice: c.product.sellingPrice,
          })),
          billDiscount: Number(billDiscount || 0),
          customerId: selectedCustomerId || null,
          paymentMethod,
          amountReceived:
            paymentMethod === 'Split Payment'
              ? paymentPreview.amountReceived
              : amountReceivedInput === ''
              ? totals.grandTotal
              : Number(amountReceivedInput),
          splitParts: paymentMethod === 'Split Payment' ? splitParts : [],
          idempotencyKey,
        }),
      });

      showToast(`Invoice ${res.invoice.invoiceNumber} generated and stock synchronized.`);
      setCompletedInvoice(res.invoice);
      setCart([]);
      setBillDiscount('0');
      setAmountReceivedInput('');
      setSplitCash('0');
      setSplitUpi('0');
      setSplitCard('0');
      await loadPosData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Billing failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ customer: Customer }>('/api/customers', {
        method: 'POST',
        body: JSON.stringify({ name: newCustName.trim(), phone: newCustPhone.trim() }),
      });
      setCustomers((prev) => [res.customer, ...prev]);
      setSelectedCustomerId(res.customer.id);
      setQuickCustOpen(false);
      setNewCustName('');
      setNewCustPhone('');
      showToast(`Customer "${res.customer.name}" added.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add customer.', 'error');
    }
  };

  const shareWhatsApp = (inv: Invoice) => {
    const lines = [
      `*${shop?.name || 'SmartStock'}* - Invoice *${inv.invoiceNumber}*`,
      `Date: ${new Date(inv.createdAt).toLocaleString('en-IN')}`,
      `Customer: ${inv.customerName}`,
      '',
      ...inv.items.map(
        (i) => `• ${i.productName} x${i.quantity} = ${formatCurrency(i.lineTotal)}`
      ),
      '',
      `Grand Total: *${formatCurrency(inv.grandTotal)}*`,
      `Paid (${inv.paymentMethod}): ${formatCurrency(inv.amountReceived)}`,
      inv.pendingBalance > 0 ? `Pending Balance: ${formatCurrency(inv.pendingBalance)}` : 'Paid in Full',
    ];
    const phoneDigits = inv.customerPhone.replace(/\D/g, '');
    const url = `https://wa.me/${phoneDigits}?text=${encodeURIComponent(lines.join('\n'))}`;
    navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    showToast('Invoice summary copied. Opening WhatsApp share link...', 'info');
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Billing &amp; Point of Sale</h1>
        <p className="text-sm text-slate-500 mt-1">
          Search or scan products, calculate GST and discounts, record payments, and synchronize stock automatically.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Product Catalog */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl shadow-xs p-4 space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Search products to bill"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && search.trim()) {
                  const exact = products.find(
                    (p) =>
                      p.barcode.toLowerCase() === search.trim().toLowerCase() ||
                      p.sku.toLowerCase() === search.trim().toLowerCase()
                  );
                  if (exact) {
                    e.preventDefault();
                    addToCart(exact);
                    setSearch('');
                  }
                }
              }}
              placeholder="Search products by name, SKU, or scan barcode and press Enter"
              className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
            />
          </div>

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">Loading products...</div>
          ) : filteredProducts.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              {products.length === 0
                ? 'No products in inventory yet. Add products in Inventory first.'
                : 'No products match your search.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 max-h-[600px] overflow-y-auto pr-1">
              {filteredProducts.map((p) => {
                const out = p.availableQuantity <= 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={out}
                    onClick={() => addToCart(p)}
                    className={`text-left p-3.5 rounded-xl border transition-colors flex flex-col justify-between ${
                      out
                        ? 'bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed'
                        : 'bg-white border-slate-200 hover:border-[#16A34A] hover:bg-emerald-50/30'
                    }`}
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900 line-clamp-2">{p.name}</p>
                      <p className="text-xs text-slate-400 font-mono mt-0.5">{p.sku}</p>
                    </div>
                    <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between">
                      <span className="text-sm font-mono tabular-nums font-bold text-slate-900">
                        {formatCurrency(p.sellingPrice)}
                      </span>
                      <span
                        className={`text-xs font-mono tabular-nums ${
                          out
                            ? 'text-red-600 font-semibold'
                            : p.stockStatus === 'Low Stock'
                            ? 'text-amber-700 font-semibold'
                            : 'text-slate-500'
                        }`}
                      >
                        {p.availableQuantity} left
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Active Bill & Checkout */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl shadow-xs p-5 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-[#16A34A]" />
              Current Bill ({cart.length} item{cart.length === 1 ? '' : 's'})
            </h2>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => setCart([])}
                className="text-xs text-red-600 hover:underline font-medium"
              >
                Clear Cart
              </button>
            )}
          </div>

          {/* Cart Items */}
          {cart.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-400">
              Select products from the left catalog to build an invoice.
            </div>
          ) : (
            <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
              {cart.map((line) => (
                <div key={line.product.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{line.product.name}</p>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        {formatCurrency(line.product.sellingPrice)} · GST {line.product.gstRate}% · Max{' '}
                        {line.product.availableQuantity}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${line.product.name}`}
                      onClick={() => removeFromCart(line.product.id)}
                      className="text-slate-400 hover:text-red-600 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Decrease quantity for ${line.product.name}`}
                        onClick={() => updateCartQty(line.product.id, line.quantity - 1)}
                        className="w-7 h-7 rounded-md bg-white border border-slate-300 flex items-center justify-center hover:bg-slate-100"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        aria-label={`Quantity for ${line.product.name}`}
                        min="0.01"
                        step="1"
                        max={line.product.availableQuantity}
                        value={line.quantity}
                        onChange={(e) => updateCartQty(line.product.id, Number(e.target.value))}
                        className="w-16 text-center py-1 text-sm font-mono tabular-nums border border-slate-300 rounded-md bg-white"
                      />
                      <button
                        type="button"
                        aria-label={`Increase quantity for ${line.product.name}`}
                        onClick={() => updateCartQty(line.product.id, line.quantity + 1)}
                        className="w-7 h-7 rounded-md bg-white border border-slate-300 flex items-center justify-center hover:bg-slate-100"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="text-xs text-slate-500">Disc ₹</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.discountAmount}
                        onChange={(e) => updateLineDiscount(line.product.id, Number(e.target.value))}
                        className="w-16 px-2 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white text-right"
                      />
                      <span className="text-sm font-mono tabular-nums font-semibold text-slate-900 min-w-[72px] text-right">
                        {formatCurrency(round2(line.quantity * line.product.sellingPrice - line.discountAmount))}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Customer Selector */}
          <div className="pt-2 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="pos-customer" className="text-xs font-medium text-slate-700">
                Customer
              </label>
              <button
                type="button"
                onClick={() => setQuickCustOpen(true)}
                className="text-xs font-medium text-[#16A34A] hover:underline flex items-center gap-1"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Quick Add Customer
              </button>
            </div>
            <select
              id="pos-customer"
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Walk-in Customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.phone ? `(${c.phone})` : ''}
                </option>
              ))}
            </select>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="pos-bill-disc" className="block text-xs font-medium text-slate-700 mb-1">
                  Bill Discount (₹)
                </label>
                <input
                  id="pos-bill-disc"
                  type="number"
                  min="0"
                  step="0.01"
                  value={billDiscount}
                  onChange={(e) => setBillDiscount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label htmlFor="pos-pay-method" className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Method
                </label>
                <select
                  id="pos-pay-method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Card">Card</option>
                  <option value="Split Payment">Split Payment</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>

            {paymentMethod === 'Split Payment' ? (
              <div className="grid grid-cols-3 gap-2 p-3 bg-slate-50 rounded-lg border border-slate-200">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Cash (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={splitCash}
                    onChange={(e) => setSplitCash(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">UPI (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={splitUpi}
                    onChange={(e) => setSplitUpi(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Card (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={splitCard}
                    onChange={(e) => setSplitCard(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label htmlFor="pos-amt-received" className="block text-xs font-medium text-slate-700 mb-1">
                  Amount Received (leave blank for full {formatCurrency(totals.grandTotal)})
                </label>
                <input
                  id="pos-amt-received"
                  type="number"
                  min="0"
                  step="0.01"
                  value={amountReceivedInput}
                  onChange={(e) => setAmountReceivedInput(e.target.value)}
                  placeholder={String(totals.grandTotal)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            )}
          </div>

          {/* Totals Summary */}
          <div className="pt-3 border-t border-slate-200 space-y-1.5 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatCurrency(totals.subtotal)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Discounts</span>
              <span className="font-mono tabular-nums">-{formatCurrency(totals.discountAmount)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>GST</span>
              <span className="font-mono tabular-nums">{formatCurrency(totals.gstAmount)}</span>
            </div>
            <div className="flex justify-between text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums text-[#16A34A]">{formatCurrency(totals.grandTotal)}</span>
            </div>
            <div className="flex justify-between text-xs text-slate-500">
              <span>Pending Balance</span>
              <span className="font-mono tabular-nums font-medium text-amber-700">
                {formatCurrency(paymentPreview.pendingBalance)}
              </span>
            </div>
            {paymentPreview.changeDue > 0 && (
              <div className="flex justify-between text-xs text-emerald-700 font-medium">
                <span>Change Due</span>
                <span className="font-mono tabular-nums">{formatCurrency(paymentPreview.changeDue)}</span>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={submitting || cart.length === 0}
            onClick={() => void handleConfirmBill()}
            className="w-full py-3 px-4 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl transition-colors disabled:opacity-50"
          >
            {submitting ? 'Confirming & Syncing Stock...' : 'Confirm & Generate Invoice'}
          </button>
        </div>
      </div>

      {/* Quick Add Customer Modal */}
      {quickCustOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-sm w-full p-6">
            <h2 className="text-base font-bold text-slate-900">Quick Add Customer</h2>
            <form onSubmit={handleQuickCreateCustomer} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Customer Name *</label>
                <input
                  type="text"
                  required
                  value={newCustName}
                  onChange={(e) => setNewCustName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
                <input
                  type="tel"
                  value={newCustPhone}
                  onChange={(e) => setNewCustPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setQuickCustOpen(false)}
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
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

      {/* Invoice Confirmation & Print / PDF / WhatsApp Modal */}
      {completedInvoice && shop && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#16A34A]">
                <CheckCircle2 className="w-5 h-5" />
                <span className="font-bold text-slate-900">Invoice {completedInvoice.invoiceNumber}</span>
              </div>
              <button
                type="button"
                aria-label="Close invoice preview"
                onClick={() => setCompletedInvoice(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div id="printable-invoice" className="p-6 space-y-4">
              <div className="flex justify-between items-start border-b border-slate-200 pb-4">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">{shop.name}</h3>
                  {shop.address && <p className="text-xs text-slate-500">{shop.address}</p>}
                  {shop.phone && <p className="text-xs text-slate-500">Phone: {shop.phone}</p>}
                  {shop.gstin && <p className="text-xs text-slate-500 font-mono">GSTIN: {shop.gstin}</p>}
                </div>
                <div className="text-right text-xs text-slate-600">
                  <p className="font-bold text-sm text-slate-900 font-mono">{completedInvoice.invoiceNumber}</p>
                  <p>{new Date(completedInvoice.createdAt).toLocaleString('en-IN')}</p>
                  <p>Billed by: {completedInvoice.employeeName} ({completedInvoice.employeeCode})</p>
                </div>
              </div>

              <div className="flex justify-between text-xs text-slate-600">
                <span>Customer: <strong className="text-slate-900">{completedInvoice.customerName}</strong></span>
                <span>Payment: <strong className="text-slate-900">{completedInvoice.paymentMethod}</strong></span>
              </div>

              <table className="w-full text-xs border-t border-b border-slate-200">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="text-left py-2 px-2">Item</th>
                    <th className="text-right py-2 px-2">Qty</th>
                    <th className="text-right py-2 px-2">Rate</th>
                    <th className="text-right py-2 px-2">GST</th>
                    <th className="text-right py-2 px-2">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {completedInvoice.items.map((it) => (
                    <tr key={it.id}>
                      <td className="py-2 px-2 font-medium text-slate-900">{it.productName}</td>
                      <td className="py-2 px-2 text-right font-mono">{it.quantity}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatCurrency(it.unitPrice)}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatCurrency(it.gstAmount)}</td>
                      <td className="py-2 px-2 text-right font-mono font-semibold">{formatCurrency(it.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="space-y-1 text-sm max-w-xs ml-auto">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono">{formatCurrency(completedInvoice.subtotal)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Discount</span>
                  <span className="font-mono">-{formatCurrency(completedInvoice.discountAmount)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>GST</span>
                  <span className="font-mono">{formatCurrency(completedInvoice.gstAmount)}</span>
                </div>
                <div className="flex justify-between font-bold text-slate-900 pt-1 border-t border-slate-200">
                  <span>Grand Total</span>
                  <span className="font-mono">{formatCurrency(completedInvoice.grandTotal)}</span>
                </div>
                <div className="flex justify-between text-xs text-slate-600">
                  <span>Amount Received</span>
                  <span className="font-mono">{formatCurrency(completedInvoice.amountReceived)}</span>
                </div>
                {completedInvoice.pendingBalance > 0 && (
                  <div className="flex justify-between text-xs text-amber-700 font-semibold">
                    <span>Pending Balance</span>
                    <span className="font-mono">{formatCurrency(completedInvoice.pendingBalance)}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3.5 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-100 flex items-center gap-1.5"
              >
                <Printer className="w-4 h-4" />
                Print
              </button>
              <button
                type="button"
                onClick={() => downloadInvoicePdf(completedInvoice, shop)}
                className="px-3.5 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                Download PDF
              </button>
              <button
                type="button"
                onClick={() => shareWhatsApp(completedInvoice)}
                className="px-3.5 py-2 bg-[#16A34A] text-white text-xs font-semibold rounded-lg hover:bg-emerald-700 flex items-center gap-1.5"
              >
                <MessageCircle className="w-4 h-4" />
                Share WhatsApp
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
