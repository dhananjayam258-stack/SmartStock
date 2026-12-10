import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Edit3,
  History,
  Package,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { exportToExcel, parseSpreadsheetFile } from '../lib/excel';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatCurrency } from '../utils/calculations';
import type { Product, StockMovement, Supplier } from '../types/smartstock';

export function InventoryPage() {
  const { hasPermission } = useAuth();
  const { showToast, confirmAction } = useToast();
  const canEdit = hasPermission('can_edit_inventory');

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const limit = 25;

  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [sortBy, setSortBy] = useState('updated_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [loading, setLoading] = useState(true);

  // Modals
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [adjustProduct, setAdjustProduct] = useState<Product | null>(null);
  const [movementsProduct, setMovementsProduct] = useState<Product | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanCodeInput, setScanCodeInput] = useState('');

  // Form state
  const [formName, setFormName] = useState('');
  const [formSku, setFormSku] = useState('');
  const [formBarcode, setFormBarcode] = useState('');
  const [formCategory, setFormCategory] = useState('General');
  const [formImageUrl, setFormImageUrl] = useState<string | null>(null);
  const [formPurchasePrice, setFormPurchasePrice] = useState('0');
  const [formSellingPrice, setFormSellingPrice] = useState('0');
  const [formGstRate, setFormGstRate] = useState('5');
  const [formQty, setFormQty] = useState('0');
  const [formMinStock, setFormMinStock] = useState('10');
  const [formExpiry, setFormExpiry] = useState('');
  const [formSupplierId, setFormSupplierId] = useState('');
  const [saving, setSaving] = useState(false);

  // Stock adjustment form
  const [adjDelta, setAdjDelta] = useState('0');
  const [adjType, setAdjType] = useState<'purchase' | 'adjustment'>('purchase');
  const [adjReason, setAdjReason] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        q: query,
        category: categoryFilter,
        status: statusFilter,
        sortBy,
        sortDir,
        page: String(page),
        limit: String(limit),
      });
      const data = await apiRequest<{
        products: Product[];
        total: number;
        categories: string[];
      }>(`/api/inventory/products?${params.toString()}`);
      setProducts(data.products);
      setTotal(data.total);
      setCategories(data.categories);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load inventory.', 'error');
    } finally {
      setLoading(false);
    }
  }, [query, categoryFilter, statusFilter, sortBy, sortDir, page, showToast]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    apiRequest<{ suppliers: Supplier[] }>('/api/suppliers')
      .then((d) => setSuppliers(d.suppliers))
      .catch(() => {});
  }, []);

  const openAddModal = () => {
    setEditingProduct(null);
    setFormName('');
    setFormSku(`SKU-${Date.now().toString(36).toUpperCase().slice(-5)}`);
    setFormBarcode('');
    setFormCategory('General');
    setFormImageUrl(null);
    setFormPurchasePrice('');
    setFormSellingPrice('');
    setFormGstRate('5');
    setFormQty('0');
    setFormMinStock('10');
    setFormExpiry('');
    setFormSupplierId('');
    setEditModalOpen(true);
  };

  const openEditModal = (p: Product) => {
    setEditingProduct(p);
    setFormName(p.name);
    setFormSku(p.sku);
    setFormBarcode(p.barcode);
    setFormCategory(p.category);
    setFormImageUrl(p.imageUrl);
    setFormPurchasePrice(String(p.purchasePrice));
    setFormSellingPrice(String(p.sellingPrice));
    setFormGstRate(String(p.gstRate));
    setFormQty(String(p.availableQuantity));
    setFormMinStock(String(p.minStockLevel));
    setFormExpiry(p.expiryDate || '');
    setFormSupplierId(p.supplierId || '');
    setEditModalOpen(true);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setFormImageUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: formName.trim(),
        sku: formSku.trim(),
        barcode: formBarcode.trim(),
        category: formCategory.trim() || 'General',
        imageUrl: formImageUrl,
        purchasePrice: Number(formPurchasePrice || 0),
        sellingPrice: Number(formSellingPrice || 0),
        gstRate: Number(formGstRate || 0),
        availableQuantity: Number(formQty || 0),
        minStockLevel: Number(formMinStock || 0),
        expiryDate: formExpiry || null,
        supplierId: formSupplierId || null,
      };
      if (editingProduct) {
        await apiRequest(`/api/inventory/products/${editingProduct.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast(`Updated "${payload.name}".`);
      } else {
        await apiRequest('/api/inventory/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast(`Added "${payload.name}" to inventory.`);
      }
      setEditModalOpen(false);
      await loadProducts();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save product.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async (p: Product) => {
    const ok = await confirmAction({
      title: `Delete "${p.name}"?`,
      message: 'This permanently removes the product if it has no linked sales or purchases.',
      confirmLabel: 'Delete Product',
      destructive: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/inventory/products/${p.id}`, { method: 'DELETE' });
      showToast(`Deleted "${p.name}".`);
      await loadProducts();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustProduct) return;
    setSaving(true);
    try {
      await apiRequest(`/api/inventory/products/${adjustProduct.id}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          delta: Number(adjDelta),
          type: adjType,
          reason: adjReason.trim() || (adjType === 'purchase' ? 'Restocked' : 'Stock adjustment'),
        }),
      });
      showToast(`Stock updated for "${adjustProduct.name}".`);
      setAdjustProduct(null);
      await loadProducts();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Stock adjustment failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const openMovementsModal = async (p: Product | null) => {
    setMovementsProduct(p);
    try {
      const q = p ? `?productId=${encodeURIComponent(p.id)}` : '';
      const data = await apiRequest<{ movements: StockMovement[] }>(`/api/inventory/movements${q}`);
      setMovements(data.movements);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load stock movements.', 'error');
    }
  };

  const handleExportExcel = () => {
    exportToExcel({
      sheetName: 'Inventory',
      filename: `smartstock-inventory-${new Date().toISOString().slice(0, 10)}.xlsx`,
      rows: products.map((p) => ({
        ID: p.id,
        Name: p.name,
        SKU: p.sku,
        Barcode: p.barcode,
        Category: p.category,
        'Purchase Price': p.purchasePrice,
        'Selling Price': p.sellingPrice,
        'GST %': p.gstRate,
        'Available Quantity': p.availableQuantity,
        'Min Stock Level': p.minStockLevel,
        Status: p.stockStatus,
        'Expiry Date': p.expiryDate || '',
      })),
    });
    showToast('Inventory exported to Excel.');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rows = await parseSpreadsheetFile(file);
      const res = await apiRequest<{ importedCount: number }>('/api/inventory/import', {
        method: 'POST',
        body: JSON.stringify({ items: rows }),
      });
      showToast(`Imported ${res.importedCount} new product(s).`);
      await loadProducts();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Import failed.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  // Barcode / QR camera scanner lifecycle
  useEffect(() => {
    if (!scannerOpen) return;
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let stopped = false;

    async function startCamera() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (videoRef.current && !stopped) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const BarcodeDetectorCtor = (window as unknown as { BarcodeDetector?: new () => { detect: (el: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
        if (BarcodeDetectorCtor && videoRef.current) {
          const detector = new BarcodeDetectorCtor();
          timer = window.setInterval(async () => {
            if (!videoRef.current || stopped) return;
            try {
              const codes = await detector.detect(videoRef.current);
              if (codes.length > 0 && codes[0].rawValue) {
                setQuery(codes[0].rawValue);
                setScannerOpen(false);
                showToast(`Scanned code: ${codes[0].rawValue}`);
              }
            } catch {
              // ignore frame read error
            }
          }, 500);
        }
      } catch {
        // Camera unavailable in headless / desktop without webcam — user can type or use USB scanner input
      }
    }

    void startCamera();
    return () => {
      stopped = true;
      if (timer) window.clearInterval(timer);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [scannerOpen, showToast]);

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Inventory Management</h1>
          <p className="text-sm text-slate-500 mt-1">
            {total} product{total === 1 ? '' : 's'} tracked in your shop database
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void openMovementsModal(null)}
            className="px-3 py-2 bg-white border border-slate-200 text-slate-700 text-xs sm:text-sm font-medium rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <History className="w-4 h-4" />
            Stock History
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3 py-2 bg-white border border-slate-200 text-slate-700 text-xs sm:text-sm font-medium rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Export Excel
          </button>
          {canEdit && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-2 bg-white border border-slate-200 text-slate-700 text-xs sm:text-sm font-medium rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                Import
              </button>
              <button
                type="button"
                onClick={openAddModal}
                className="px-4 py-2 bg-[#16A34A] hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Add Product
              </button>
            </>
          )}
        </div>
      </div>

      {/* Prominent Top Search Bar + Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Search inventory products"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search your products by name, ID, SKU or barcode"
              className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setScanCodeInput('');
              setScannerOpen(true);
            }}
            className="px-3.5 py-2.5 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <Camera className="w-4 h-4" />
            Scan Barcode / QR
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label htmlFor="inv-cat-filter" className="text-xs font-medium text-slate-500">
              Category:
            </label>
            <select
              id="inv-cat-filter"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="All">All Categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="inv-status-filter" className="text-xs font-medium text-slate-500">
              Stock Status:
            </label>
            <select
              id="inv-status-filter"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="All">All Statuses</option>
              <option value="In Stock">In Stock</option>
              <option value="Low Stock">Low Stock</option>
              <option value="Out of Stock">Out of Stock</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="inv-sort-by" className="text-xs font-medium text-slate-500">
              Sort:
            </label>
            <select
              id="inv-sort-by"
              value={`${sortBy}:${sortDir}`}
              onChange={(e) => {
                const [by, dir] = e.target.value.split(':');
                setSortBy(by);
                setSortDir(dir as 'asc' | 'desc');
              }}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="updated_at:desc">Recently Updated</option>
              <option value="name:asc">Name (A-Z)</option>
              <option value="availableQuantity:asc">Quantity (Low to High)</option>
              <option value="availableQuantity:desc">Quantity (High to Low)</option>
              <option value="sellingPrice:desc">Selling Price (High to Low)</option>
              <option value="expiryDate:asc">Expiry Date (Earliest)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Product Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading inventory...</div>
        ) : products.length === 0 ? (
          <div className="p-12 text-center">
            <Package className="w-10 h-10 text-slate-300 mx-auto" />
            <h2 className="mt-3 text-base font-semibold text-slate-900">
              {query || categoryFilter !== 'All' || statusFilter !== 'All'
                ? 'No matching products found'
                : 'Your inventory is currently empty'}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {query
                ? 'Try a different product name, ID, SKU, or barcode.'
                : 'Add your first product or import a spreadsheet to start tracking stock.'}
            </p>
            {canEdit && !query && (
              <button
                type="button"
                onClick={openAddModal}
                className="mt-4 px-4 py-2 bg-[#16A34A] text-white text-sm font-semibold rounded-lg hover:bg-emerald-700"
              >
                Add First Product
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Product</th>
                    <th className="text-left px-4 py-3 font-medium">SKU / Barcode</th>
                    <th className="text-left px-4 py-3 font-medium">Category</th>
                    <th className="text-right px-4 py-3 font-medium">Purchase</th>
                    <th className="text-right px-4 py-3 font-medium">Selling</th>
                    <th className="text-right px-4 py-3 font-medium">Available</th>
                    <th className="text-left px-4 py-3 font-medium">Status</th>
                    <th className="text-left px-4 py-3 font-medium">Expiry</th>
                    <th className="text-right px-4 py-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products.map((p) => {
                    const isExpiring =
                      p.expiryDate && (Date.parse(p.expiryDate) - Date.now()) / (1000 * 60 * 60 * 24) <= 14;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            {p.imageUrl ? (
                              <img
                                src={p.imageUrl}
                                alt={p.name}
                                className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                                <Package className="w-4 h-4" />
                              </div>
                            )}
                            <div>
                              <p className="font-semibold text-slate-900">{p.name}</p>
                              <p className="text-xs text-slate-400 font-mono">{p.id}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600">
                          <div>{p.sku}</div>
                          {p.barcode && <div className="text-slate-400">{p.barcode}</div>}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{p.category}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                          {formatCurrency(p.purchasePrice)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-slate-900">
                          {formatCurrency(p.sellingPrice)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {p.availableQuantity}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`text-xs font-semibold ${
                              p.stockStatus === 'Out of Stock'
                                ? 'text-red-600'
                                : p.stockStatus === 'Low Stock'
                                ? 'text-amber-700'
                                : 'text-[#16A34A]'
                            }`}
                          >
                            {p.stockStatus}
                          </span>
                        </td>
                        <td className={`px-4 py-3 text-xs font-mono ${isExpiring ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>
                          {p.expiryDate || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              aria-label={`View stock history for ${p.name}`}
                              title="Stock Movement History"
                              onClick={() => void openMovementsModal(p)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                            >
                              <History className="w-4 h-4" />
                            </button>
                            {canEdit && (
                              <>
                                <button
                                  type="button"
                                  aria-label={`Adjust stock for ${p.name}`}
                                  title="Restock / Adjust Stock"
                                  onClick={() => {
                                    setAdjustProduct(p);
                                    setAdjDelta('10');
                                    setAdjType('purchase');
                                    setAdjReason('');
                                  }}
                                  className="p-1.5 text-slate-500 hover:text-[#16A34A] hover:bg-emerald-50 rounded-md"
                                >
                                  <SlidersHorizontal className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Edit ${p.name}`}
                                  title="Edit Product"
                                  onClick={() => openEditModal(p)}
                                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete ${p.name}`}
                                  title="Delete Product"
                                  onClick={() => void handleDeleteProduct(p)}
                                  className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-md"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>
                  Page {page} of {totalPages} ({total} total)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                    className="px-3 py-1 border border-slate-300 rounded-md disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    className="px-3 py-1 border border-slate-300 rounded-md disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Add / Edit Product Modal */}
      {editModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h2 id="product-modal-title" className="text-lg font-bold text-slate-900">
                {editingProduct ? `Edit ${editingProduct.name}` : 'Add New Product'}
              </h2>
              <button
                type="button"
                aria-label="Close product modal"
                onClick={() => setEditModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="prod-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Product Name *
                  </label>
                  <input
                    id="prod-name"
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Basmati Rice 5kg"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="prod-sku" className="block text-xs font-medium text-slate-700 mb-1">
                    SKU *
                  </label>
                  <input
                    id="prod-sku"
                    type="text"
                    required
                    value={formSku}
                    onChange={(e) => setFormSku(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="prod-barcode" className="block text-xs font-medium text-slate-700 mb-1">
                    Barcode / QR
                  </label>
                  <input
                    id="prod-barcode"
                    type="text"
                    value={formBarcode}
                    onChange={(e) => setFormBarcode(e.target.value)}
                    placeholder="8901234567890"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="prod-category" className="block text-xs font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <input
                    id="prod-category"
                    type="text"
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value)}
                    placeholder="Grains & Staples"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="prod-supplier" className="block text-xs font-medium text-slate-700 mb-1">
                    Supplier
                  </label>
                  <select
                    id="prod-supplier"
                    value={formSupplierId}
                    onChange={(e) => setFormSupplierId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="prod-cost" className="block text-xs font-medium text-slate-700 mb-1">
                    Purchase Price *
                  </label>
                  <input
                    id="prod-cost"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={formPurchasePrice}
                    onChange={(e) => setFormPurchasePrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="prod-sell" className="block text-xs font-medium text-slate-700 mb-1">
                    Selling Price *
                  </label>
                  <input
                    id="prod-sell"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={formSellingPrice}
                    onChange={(e) => setFormSellingPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="prod-qty" className="block text-xs font-medium text-slate-700 mb-1">
                    Available Qty *
                  </label>
                  <input
                    id="prod-qty"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={formQty}
                    onChange={(e) => setFormQty(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="prod-min" className="block text-xs font-medium text-slate-700 mb-1">
                    Min Stock Level
                  </label>
                  <input
                    id="prod-min"
                    type="number"
                    step="0.01"
                    min="0"
                    value={formMinStock}
                    onChange={(e) => setFormMinStock(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="prod-gst" className="block text-xs font-medium text-slate-700 mb-1">
                    GST Rate (%)
                  </label>
                  <input
                    id="prod-gst"
                    type="number"
                    step="0.1"
                    min="0"
                    value={formGstRate}
                    onChange={(e) => setFormGstRate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="prod-expiry" className="block text-xs font-medium text-slate-700 mb-1">
                    Expiry Date
                  </label>
                  <input
                    id="prod-expiry"
                    type="date"
                    value={formExpiry}
                    onChange={(e) => setFormExpiry(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="prod-img" className="block text-xs font-medium text-slate-700 mb-1">
                    Product Image
                  </label>
                  <input
                    id="prod-img"
                    type="file"
                    accept="image/*"
                    onChange={handleImageUpload}
                    className="w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] hover:bg-emerald-700 rounded-lg disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingProduct ? 'Save Changes' : 'Create Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Adjustment / Restock Modal */}
      {adjustProduct && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="adjust-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md w-full p-6">
            <h2 id="adjust-modal-title" className="text-lg font-bold text-slate-900">
              Restock / Adjust Stock
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              {adjustProduct.name} · Current stock:{' '}
              <span className="font-mono font-semibold text-slate-900">{adjustProduct.availableQuantity}</span>
            </p>
            <form onSubmit={handleAdjustStock} className="mt-4 space-y-4">
              <div>
                <label htmlFor="adj-type" className="block text-xs font-medium text-slate-700 mb-1">
                  Movement Type
                </label>
                <select
                  id="adj-type"
                  value={adjType}
                  onChange={(e) => setAdjType(e.target.value as 'purchase' | 'adjustment')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="purchase">Restock (+ quantity)</option>
                  <option value="adjustment">Manual Stock Adjustment (+ or -)</option>
                </select>
              </div>
              <div>
                <label htmlFor="adj-delta" className="block text-xs font-medium text-slate-700 mb-1">
                  Quantity Change (use negative to deduct)
                </label>
                <input
                  id="adj-delta"
                  type="number"
                  step="0.01"
                  required
                  value={adjDelta}
                  onChange={(e) => setAdjDelta(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label htmlFor="adj-reason" className="block text-xs font-medium text-slate-700 mb-1">
                  Reason / Reference
                </label>
                <input
                  id="adj-reason"
                  type="text"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="Damaged goods / Physical count / Restock"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjustProduct(null)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] rounded-lg hover:bg-emerald-700"
                >
                  Apply Stock Update
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Movement History Modal */}
      {(movementsProduct !== null || movements.length > 0) && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-3xl w-full max-h-[85vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                Stock Movement History {movementsProduct ? `· ${movementsProduct.name}` : '(All Products)'}
              </h2>
              <button
                type="button"
                aria-label="Close stock movement history"
                onClick={() => {
                  setMovementsProduct(null);
                  setMovements([]);
                }}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-6">
              {movements.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-6">No stock movements recorded yet.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left py-2">Date</th>
                      <th className="text-left py-2">Product</th>
                      <th className="text-left py-2">Type</th>
                      <th className="text-right py-2">Change</th>
                      <th className="text-right py-2">Balance</th>
                      <th className="text-left py-2 pl-4">Reason / Actor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {movements.map((m) => (
                      <tr key={m.id}>
                        <td className="py-2.5 text-xs text-slate-500">
                          {new Date(m.createdAt).toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 font-medium text-slate-900">{m.productName}</td>
                        <td className="py-2.5 capitalize text-slate-600">{m.movementType}</td>
                        <td
                          className={`py-2.5 text-right font-mono tabular-nums font-semibold ${
                            m.quantityChange >= 0 ? 'text-[#16A34A]' : 'text-red-600'
                          }`}
                        >
                          {m.quantityChange > 0 ? `+${m.quantityChange}` : m.quantityChange}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {m.previousQuantity} → {m.newQuantity}
                        </td>
                        <td className="py-2.5 pl-4 text-xs text-slate-600">
                          {m.reason} · <span className="text-slate-400">{m.actorName}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Barcode / QR Scanner Modal */}
      {scannerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Barcode &amp; QR Scanner</h2>
              <button
                type="button"
                aria-label="Close scanner"
                onClick={() => setScannerOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="aspect-video bg-slate-950 rounded-lg overflow-hidden flex items-center justify-center">
              <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setQuery(scanCodeInput.trim());
                setScannerOpen(false);
              }}
              className="space-y-3"
            >
              <label htmlFor="manual-barcode" className="block text-xs font-medium text-slate-600">
                Or scan with a USB barcode gun / type code manually:
              </label>
              <div className="flex gap-2">
                <input
                  id="manual-barcode"
                  type="text"
                  autoFocus
                  value={scanCodeInput}
                  onChange={(e) => setScanCodeInput(e.target.value)}
                  placeholder="Enter barcode, SKU, or QR value"
                  className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#16A34A] text-white text-sm font-semibold rounded-lg"
                >
                  Lookup
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
