import React, { useCallback, useEffect, useState } from 'react';
import { Download, Edit3, Plus, Search } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadTablePdf } from '../lib/pdf';
import { exportToExcel } from '../lib/excel';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatCurrency } from '../utils/calculations';
import type { Expense, ExpenseCategory, PaymentMethod } from '../types/smartstock';

const CATEGORIES: ExpenseCategory[] = [
  'Rent',
  'Electricity',
  'Water',
  'Employee Salary',
  'Transport',
  'Maintenance',
  'Packaging',
  'Internet',
  'Other',
];

export function ExpensesPage() {
  const { shop } = useAuth();
  const { showToast } = useToast();

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState('All');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [expDate, setExpDate] = useState(new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<ExpenseCategory>('Rent');
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [description, setDescription] = useState('');

  const loadExpenses = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ q: query, category: catFilter });
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const data = await apiRequest<{ expenses: Expense[] }>(`/api/expenses?${params.toString()}`);
      setExpenses(data.expenses);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load expenses.', 'error');
    } finally {
      setLoading(false);
    }
  }, [query, catFilter, fromDate, toDate, showToast]);

  useEffect(() => {
    void loadExpenses();
  }, [loadExpenses]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        expenseDate: expDate,
        category,
        amount: Number(amount),
        paymentMethod,
        description,
      };
      if (editing) {
        await apiRequest(`/api/expenses/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast('Expense updated and audit log recorded.');
      } else {
        await apiRequest('/api/expenses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Operating expense recorded.');
      }
      setModalOpen(false);
      await loadExpenses();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save expense.', 'error');
    }
  };

  const totalAmount = expenses.reduce((acc, e) => acc + e.amount, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Expenses Management</h1>
          <p className="text-sm text-slate-500 mt-1">
            Operating expenses are kept separate from inventory purchases for accurate Net Profit.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              shop &&
              downloadTablePdf({
                title: 'Operating Expenses Report',
                subtitle: `Total: ${formatCurrency(totalAmount)}`,
                shopName: shop.name,
                columns: ['ID', 'Date', 'Category', 'Method', 'Description', 'Amount'],
                rows: expenses.map((e) => [
                  e.id,
                  e.expenseDate,
                  e.category,
                  e.paymentMethod,
                  e.description || '-',
                  formatCurrency(e.amount),
                ]),
                filename: 'smartstock-expenses.pdf',
              })
            }
            className="px-3 py-2 bg-white border border-slate-200 text-slate-700 text-xs sm:text-sm font-medium rounded-lg hover:bg-slate-50 flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" />
            PDF
          </button>
          <button
            type="button"
            onClick={() =>
              exportToExcel({
                sheetName: 'Expenses',
                filename: 'smartstock-expenses.xlsx',
                rows: expenses.map((e) => ({
                  ID: e.id,
                  Date: e.expenseDate,
                  Category: e.category,
                  'Payment Method': e.paymentMethod,
                  Description: e.description,
                  Amount: e.amount,
                })),
              })
            }
            className="px-3 py-2 bg-white border border-slate-200 text-slate-700 text-xs sm:text-sm font-medium rounded-lg hover:bg-slate-50 flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" />
            Excel
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setExpDate(new Date().toISOString().slice(0, 10));
              setCategory('Rent');
              setAmount('');
              setPaymentMethod('Cash');
              setDescription('');
              setModalOpen(true);
            }}
            className="px-4 py-2 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Add Expense
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col md:flex-row gap-3 items-center">
        <div className="relative flex-1 w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search expenses by description, category, or ID"
            className="w-full pl-10 pr-4 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <select
          aria-label="Filter by expense category"
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white w-full md:w-auto"
        >
          <option value="All">All Categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <input
          type="date"
          aria-label="From date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg w-full md:w-auto"
        />
        <input
          type="date"
          aria-label="To date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg w-full md:w-auto"
        />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading expenses...</div>
        ) : expenses.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No operating expenses recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Date</th>
                  <th className="text-left px-4 py-3 font-medium">Category</th>
                  <th className="text-left px-4 py-3 font-medium">Description</th>
                  <th className="text-left px-4 py-3 font-medium">Payment Method</th>
                  <th className="text-right px-4 py-3 font-medium">Amount</th>
                  <th className="text-right px-4 py-3 font-medium">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expenses.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{ex.expenseDate}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{ex.category}</td>
                    <td className="px-4 py-3 text-slate-600">{ex.description || '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{ex.paymentMethod}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatCurrency(ex.amount)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        aria-label={`Edit expense ${ex.id}`}
                        onClick={() => {
                          setEditing(ex);
                          setExpDate(ex.expenseDate);
                          setCategory(ex.category);
                          setAmount(String(ex.amount));
                          setPaymentMethod(ex.paymentMethod);
                          setDescription(ex.description);
                          setModalOpen(true);
                        }}
                        className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold">
                <tr>
                  <td colSpan={4} className="px-4 py-3 text-right text-slate-700">
                    Total Operating Expenses
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                    {formatCurrency(totalAmount)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md w-full p-6">
            <h2 className="text-lg font-bold text-slate-900">{editing ? 'Edit Expense' : 'Record Expense'}</h2>
            <form onSubmit={handleSave} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
                <input
                  type="date"
                  required
                  value={expDate}
                  onChange={(e) => setExpDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Card">Card</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Monthly shop rent / Electricity bill"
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
                  Save Expense
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
