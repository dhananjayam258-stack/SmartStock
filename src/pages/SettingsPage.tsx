import React, { useEffect, useRef, useState } from 'react';
import { Download, RotateCcw, Save, Trash2, Upload } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { PaymentMethod } from '../types/smartstock';

const ALL_METHODS: PaymentMethod[] = ['Cash', 'UPI', 'Card', 'Split Payment', 'Other'];

interface SettingsPageProps {
  onDataChanged?: () => void;
}

export function SettingsPage({ onDataChanged }: SettingsPageProps) {
  const { user, shop, settings, refreshSession } = useAuth();
  const { showToast, confirmAction } = useToast();
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const [ownerName, setOwnerName] = useState(user?.name || '');
  const [shopName, setShopName] = useState(shop?.name || '');
  const [address, setAddress] = useState(shop?.address || '');
  const [phone, setPhone] = useState(shop?.phone || '');
  const [gstin, setGstin] = useState(shop?.gstin || '');
  const [logoUrl, setLogoUrl] = useState<string | null>(shop?.logoUrl || null);

  const [defaultGstRate, setDefaultGstRate] = useState(String(settings?.defaultGstRate ?? 5));
  const [gstEnabled, setGstEnabled] = useState(Boolean(settings?.gstEnabled ?? true));
  const [invoicePrefix, setInvoicePrefix] = useState(settings?.invoicePrefix || 'INV');
  const [invoiceFooter, setInvoiceFooter] = useState(settings?.invoiceFooter || 'Thank you for your business.');
  const [upiId, setUpiId] = useState(settings?.upiId || '');
  const [acceptedMethods, setAcceptedMethods] = useState<PaymentMethod[]>(
    settings?.acceptedMethods || ALL_METHODS
  );
  const [sessionInactivityMinutes, setSessionInactivityMinutes] = useState(
    String(settings?.sessionInactivityMinutes ?? 30)
  );
  const [openingBalance, setOpeningBalance] = useState(String(settings?.openingBalance ?? 0));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (user && shop && settings) {
      setOwnerName(user.name);
      setShopName(shop.name);
      setAddress(shop.address);
      setPhone(shop.phone);
      setGstin(shop.gstin);
      setLogoUrl(shop.logoUrl);
      setDefaultGstRate(String(settings.defaultGstRate));
      setGstEnabled(settings.gstEnabled);
      setInvoicePrefix(settings.invoicePrefix);
      setInvoiceFooter(settings.invoiceFooter);
      setUpiId(settings.upiId);
      setAcceptedMethods(settings.acceptedMethods);
      setSessionInactivityMinutes(String(settings.sessionInactivityMinutes));
      setOpeningBalance(String(settings.openingBalance));
    }
  }, [user, shop, settings]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      showToast('Logo image must be smaller than 1 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setLogoUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const toggleMethod = (m: PaymentMethod) => {
    setAcceptedMethods((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (acceptedMethods.length === 0) {
      showToast('Select at least one accepted payment method.', 'error');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          ownerName,
          shopName,
          address,
          phone,
          gstin,
          logoUrl,
          defaultGstRate: Number(defaultGstRate || 0),
          gstEnabled,
          invoicePrefix,
          invoiceFooter,
          upiId,
          acceptedMethods,
          sessionInactivityMinutes: Number(sessionInactivityMinutes || 30),
          openingBalance: Number(openingBalance || 0),
        }),
      });
      await refreshSession();
      showToast('Shop settings saved.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadBackup = async () => {
    try {
      const backup = await apiRequest<Record<string, unknown>>('/api/backup');
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `smartstock-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Full shop JSON backup downloaded.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Backup failed.', 'error');
    }
  };

  const handleRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    const ok = await confirmAction({
      title: 'Restore Shop Data from Backup?',
      message:
        'This will replace your current categories, suppliers, products, customers, and expenses with the records inside the backup JSON file.',
      confirmLabel: 'Restore Backup',
      destructive: true,
    });
    if (!ok) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await apiRequest('/api/restore', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      showToast('Backup restored successfully.');
      onDataChanged?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid backup file.', 'error');
    }
  };

  const handleResetWorkspace = async () => {
    const ok = await confirmAction({
      title: 'Reset All Business Data?',
      message:
        'This permanently clears all products, invoices, customers, suppliers, purchases, expenses, and transactions for this shop while keeping your Owner account and Shop profile intact.',
      confirmLabel: 'Reset Workspace',
      destructive: true,
    });
    if (!ok) return;

    try {
      await apiRequest('/api/reset-workspace', { method: 'POST' });
      showToast('Shop workspace reset to clean empty state.');
      onDataChanged?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to reset workspace.', 'error');
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Shop Settings &amp; Backups</h1>
        <p className="text-sm text-slate-500 mt-1">
          Configure your shop profile, GST &amp; invoice preferences, accepted payment methods, and JSON backup/restore.
        </p>
      </div>

      <form onSubmit={handleSaveSettings} className="space-y-6">
        {/* Shop Profile */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-3">Shop Profile</h2>

          <div className="flex items-center gap-4">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="Shop logo"
                className="w-16 h-16 rounded-xl object-cover border border-slate-200"
              />
            ) : (
              <div className="w-16 h-16 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-xs text-slate-400">
                No Logo
              </div>
            )}
            <div className="space-y-1.5">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50">
                <Upload className="w-3.5 h-3.5" />
                Upload Shop Logo
                <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
              </label>
              {logoUrl && (
                <button
                  type="button"
                  onClick={() => setLogoUrl(null)}
                  className="ml-3 text-xs text-red-600 hover:underline"
                >
                  Remove
                </button>
              )}
              <p className="text-[11px] text-slate-400">PNG/JPG under 1 MB. Shown in sidebar and invoices.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Owner Name *</label>
              <input
                type="text"
                required
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Shop Name *</label>
              <input
                type="text"
                required
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN / Tax ID</label>
              <input
                type="text"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Shop Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        </div>

        {/* Billing, Tax & Security */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-3">
            Tax, Billing &amp; Staff Session Rules
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default GST %</label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={defaultGstRate}
                onChange={(e) => setDefaultGstRate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Prefix</label>
              <input
                type="text"
                value={invoicePrefix}
                onChange={(e) => setInvoicePrefix(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Shop UPI ID</label>
              <input
                type="text"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="shop@upi"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Opening Cash Balance (₹)</label>
              <input
                type="number"
                step="0.01"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Session Inactivity Timeout (mins)
              </label>
              <input
                type="number"
                min="5"
                value={sessionInactivityMinutes}
                onChange={(e) => setSessionInactivityMinutes(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gstEnabled}
                  onChange={(e) => setGstEnabled(e.target.checked)}
                  className="rounded border-slate-300 text-[#16A34A] focus:ring-[#16A34A]"
                />
                Enable GST Calculation on POS Bills
              </label>
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Footer Note</label>
              <input
                type="text"
                value={invoiceFooter}
                onChange={(e) => setInvoiceFooter(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-700 mb-2">Accepted Payment Methods</p>
            <div className="flex flex-wrap gap-3">
              {ALL_METHODS.map((m) => (
                <label
                  key={m}
                  className="flex items-center gap-2 px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 cursor-pointer hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={acceptedMethods.includes(m)}
                    onChange={() => toggleMethod(m)}
                    className="rounded border-slate-300 text-[#16A34A] focus:ring-[#16A34A]"
                  />
                  {m}
                </label>
              ))}
            </div>
          </div>

          <div className="pt-3 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg flex items-center gap-2 disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>
      </form>

      {/* Backup, Restore & Reset */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-6 space-y-4">
        <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-3">
          Backup, Restore &amp; Workspace Reset
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleDownloadBackup()}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            Download Full JSON Backup
          </button>

          <button
            type="button"
            onClick={() => restoreInputRef.current?.click()}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            Restore from Backup JSON
          </button>
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleRestoreBackup}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => void handleResetWorkspace()}
            className="px-4 py-2 text-sm font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 flex items-center gap-2 ml-auto"
          >
            <Trash2 className="w-4 h-4" />
            Reset Business Data
          </button>
        </div>
      </div>
    </div>
  );
}
