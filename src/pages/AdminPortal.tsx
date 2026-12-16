import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import {
  Activity,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { auth, googleAuthProvider } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  AdminOverviewStats,
  AdminShopSummary,
  AuthAuditEventRecord,
  PlatformAdminUser,
} from '../types/smartstock';

const ALLOWED_ADMIN_EMAIL = 'dhananjaya.m258@gmail.com';

interface AdminStatusResponse {
  authenticated: boolean;
  adminEmail: string;
  hasConfiguredPassword: boolean;
  envPasscodeActive: boolean;
  admin: PlatformAdminUser | null;
}

interface AdminPortalProps {
  onExitToShop: () => void;
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatCurrency(val: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(val || 0);
}

function formatEventLabel(eventType: AuthAuditEventRecord['eventType']): {
  label: string;
  toneClass: string;
} {
  switch (eventType) {
    case 'login':
      return { label: 'Logged In', toneClass: 'text-[#16A34A]' };
    case 'register':
      return { label: 'Registered', toneClass: 'text-sky-700' };
    case 'logout':
      return { label: 'Logged Out', toneClass: 'text-slate-700' };
    case 'auto_logout':
      return { label: 'Auto-Logout', toneClass: 'text-amber-700' };
    case 'login_failed':
      return { label: 'Blocked / Failed', toneClass: 'text-red-600' };
    default:
      return { label: eventType, toneClass: 'text-slate-600' };
  }
}

function formatMethodLabel(method: string): string {
  switch (method) {
    case 'password':
      return 'Owner Password';
    case 'google':
      return 'Owner Google';
    case 'pin':
      return 'Join Code + PIN';
    case 'employee_id':
      return 'Employee ID';
    case 'session':
      return 'Manual Log Out';
    case 'inactivity_timeout':
      return 'Inactivity Timeout';
    case 'admin_google':
      return 'Admin Google';
    case 'admin_password':
      return 'Admin Password';
    case 'admin_enter_shop':
      return 'Admin Entered Shop';
    default:
      return method;
  }
}

export function AdminPortal({ onExitToShop }: AdminPortalProps) {
  const { refreshSession } = useAuth();
  const { showToast } = useToast();

  const [checkingAuth, setCheckingAuth] = useState(true);
  const [adminUser, setAdminUser] = useState<PlatformAdminUser | null>(null);
  const [hasConfiguredPassword, setHasConfiguredPassword] = useState(true);
  const [envPasscodeActive, setEnvPasscodeActive] = useState(false);

  // Login / First-run setup form
  const [emailInput, setEmailInput] = useState(ALLOWED_ADMIN_EMAIL);
  const [nameInput, setNameInput] = useState('Dhananjaya M');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Dashboard data
  const [activeTab, setActiveTab] = useState<'activity' | 'shops'>('activity');
  const [loadingData, setLoadingData] = useState(false);
  const [stats, setStats] = useState<AdminOverviewStats | null>(null);
  const [shops, setShops] = useState<AdminShopSummary[]>([]);
  const [events, setEvents] = useState<AuthAuditEventRecord[]>([]);

  // Activity filters
  const [eventSearch, setEventSearch] = useState('');
  const [eventTypeFilter, setEventTypeFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [shopFilter, setShopFilter] = useState('all');
  const [startDateFilter, setStartDateFilter] = useState('');
  const [endDateFilter, setEndDateFilter] = useState('');

  // Shops filters
  const [shopSearch, setShopSearch] = useState('');
  const [shopOwnershipFilter, setShopOwnershipFilter] = useState<'all' | 'mine'>('all');
  const [copiedJoinCode, setCopiedJoinCode] = useState<string | null>(null);

  // Add Shop modal
  const [showAddShopModal, setShowAddShopModal] = useState(false);
  const [createMode, setCreateMode] = useState<'mine' | 'other'>('mine');
  const [newShopName, setNewShopName] = useState('');
  const [newShopPhone, setNewShopPhone] = useState('');
  const [newShopAddress, setNewShopAddress] = useState('');
  const [newShopGstin, setNewShopGstin] = useState('');
  const [newOwnerName, setNewOwnerName] = useState('');
  const [newOwnerEmail, setNewOwnerEmail] = useState('');
  const [newOwnerPassword, setNewOwnerPassword] = useState('');
  const [openAfterCreate, setOpenAfterCreate] = useState(false);
  const [creatingShop, setCreatingShop] = useState(false);

  // Delete Shop modal
  const [shopToDelete, setShopToDelete] = useState<AdminShopSummary | null>(null);
  const [deletingShop, setDeletingShop] = useState(false);
  const [enteringShopId, setEnteringShopId] = useState<string | null>(null);

  const loadAuthStatus = useCallback(async () => {
    try {
      const status = await apiRequest<AdminStatusResponse>('/api/admin/auth/status');
      setHasConfiguredPassword(status.hasConfiguredPassword);
      setEnvPasscodeActive(status.envPasscodeActive);
      setAdminUser(status.authenticated ? status.admin : null);
    } catch {
      setAdminUser(null);
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  const loadDashboardData = useCallback(async () => {
    setLoadingData(true);
    try {
      const query = new URLSearchParams();
      if (eventTypeFilter !== 'all') query.set('eventType', eventTypeFilter);
      if (roleFilter !== 'all') query.set('actorRole', roleFilter);
      if (shopFilter !== 'all') query.set('shopId', shopFilter);
      if (startDateFilter) query.set('startDate', startDateFilter);
      if (endDateFilter) query.set('endDate', endDateFilter);
      if (eventSearch.trim()) query.set('search', eventSearch.trim());
      query.set('limit', '300');

      const [overviewRes, eventsRes] = await Promise.all([
        apiRequest<{ stats: AdminOverviewStats; shops: AdminShopSummary[] }>('/api/admin/overview'),
        apiRequest<{ events: AuthAuditEventRecord[] }>(`/api/admin/auth-events?${query.toString()}`),
      ]);

      setStats(overviewRes.stats);
      setShops(overviewRes.shops);
      setEvents(eventsRes.events);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load admin data.', 'error');
    } finally {
      setLoadingData(false);
    }
  }, [eventTypeFilter, roleFilter, shopFilter, startDateFilter, endDateFilter, eventSearch, showToast]);

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  useEffect(() => {
    if (adminUser) {
      void loadDashboardData();
    }
  }, [adminUser, loadDashboardData]);

  const handleGoogleAdminLogin = async () => {
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const email = (cred.user.email || '').trim().toLowerCase();
      if (email !== ALLOWED_ADMIN_EMAIL) {
        await signOut(auth).catch(() => undefined);
        throw new Error(`Access denied for ${email || 'this account'}. Only ${ALLOWED_ADMIN_EMAIL} is allowed.`);
      }
      const idToken = await cred.user.getIdToken();
      const res = await apiRequest<{ admin: PlatformAdminUser }>('/api/admin/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      setAdminUser(res.admin);
      showToast('Signed into Platform Admin Dashboard.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const cleanEmail = emailInput.trim().toLowerCase();
    if (cleanEmail !== ALLOWED_ADMIN_EMAIL) {
      setAuthError(`Only ${ALLOWED_ADMIN_EMAIL} is authorized to access this Admin Dashboard.`);
      return;
    }

    setAuthSubmitting(true);
    try {
      if (!hasConfiguredPassword) {
        if (passwordInput.length < 8) {
          throw new Error('Password must be at least 8 characters.');
        }
        if (passwordInput !== confirmPasswordInput) {
          throw new Error('Passwords do not match.');
        }
        const res = await apiRequest<{ admin: PlatformAdminUser }>('/api/admin/auth/claim', {
          method: 'POST',
          body: JSON.stringify({
            email: cleanEmail,
            name: nameInput.trim() || 'Dhananjaya M',
            password: passwordInput,
          }),
        });
        setHasConfiguredPassword(true);
        setAdminUser(res.admin);
        setPasswordInput('');
        setConfirmPasswordInput('');
        showToast('Admin password saved and signed in.');
      } else {
        const res = await apiRequest<{ admin: PlatformAdminUser }>('/api/admin/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: cleanEmail,
            password: passwordInput,
          }),
        });
        setAdminUser(res.admin);
        setPasswordInput('');
        showToast('Signed into Platform Admin Dashboard.');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Admin sign-in failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      await Promise.allSettled([
        apiRequest('/api/admin/auth/logout', { method: 'POST' }),
        signOut(auth),
      ]);
    } finally {
      setAdminUser(null);
      setStats(null);
      setShops([]);
      setEvents([]);
      showToast('Logged out of Platform Admin.', 'info');
    }
  };

  const handleCreateShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newShopName.trim()) return;
    setCreatingShop(true);
    try {
      const payload =
        createMode === 'mine'
          ? {
              shopName: newShopName.trim(),
              phone: newShopPhone.trim(),
              address: newShopAddress.trim(),
              gstin: newShopGstin.trim(),
              ownerName: adminUser?.name || 'Dhananjaya M',
              ownerEmail: ALLOWED_ADMIN_EMAIL,
            }
          : {
              shopName: newShopName.trim(),
              phone: newShopPhone.trim(),
              address: newShopAddress.trim(),
              gstin: newShopGstin.trim(),
              ownerName: newOwnerName.trim(),
              ownerEmail: newOwnerEmail.trim(),
              ownerPassword: newOwnerPassword || undefined,
            };

      const res = await apiRequest<{ shop: AdminShopSummary }>('/api/admin/shops', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      showToast(`Created shop "${res.shop.name}" cleanly.`);
      setShowAddShopModal(false);
      setNewShopName('');
      setNewShopPhone('');
      setNewShopAddress('');
      setNewShopGstin('');
      setNewOwnerName('');
      setNewOwnerEmail('');
      setNewOwnerPassword('');

      if (createMode === 'mine' && openAfterCreate) {
        setOpenAfterCreate(false);
        await handleEnterOwnShop(res.shop.id);
        return;
      }

      setOpenAfterCreate(false);
      await loadDashboardData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create shop.', 'error');
    } finally {
      setCreatingShop(false);
    }
  };

  const handleEnterOwnShop = async (shopId: string) => {
    setEnteringShopId(shopId);
    try {
      await apiRequest(`/api/admin/shops/${shopId}/enter`, { method: 'POST' });
      await refreshSession();
      showToast('Opened your shop workspace.');
      onExitToShop();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to open shop workspace.', 'error');
    } finally {
      setEnteringShopId(null);
    }
  };

  const handleDeleteShop = async () => {
    if (!shopToDelete) return;
    setDeletingShop(true);
    try {
      await apiRequest(`/api/admin/shops/${shopToDelete.id}`, { method: 'DELETE' });
      await refreshSession();
      showToast(`Deleted shop "${shopToDelete.name}".`);
      setShopToDelete(null);
      await loadDashboardData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete shop.', 'error');
    } finally {
      setDeletingShop(false);
    }
  };

  const handleCopyJoinCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedJoinCode(code);
      setTimeout(() => setCopiedJoinCode(null), 1500);
    } catch {
      showToast(`Join Code: ${code}`, 'info');
    }
  };

  const handleExportEventsCsv = () => {
    const headers = ['Timestamp', 'Event', 'Role', 'Name', 'Email', 'Employee ID', 'Shop', 'Method'];
    const lines = [
      headers.join(','),
      ...events.map((ev) =>
        [
          ev.createdAt,
          ev.eventType,
          ev.actorRole,
          ev.actorName,
          ev.actorEmail || '',
          ev.employeeCode || '',
          ev.shopName || 'Platform',
          ev.authMethod,
        ]
          .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `smartstock-auth-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredShops = useMemo(() => {
    const q = shopSearch.trim().toLowerCase();
    return shops.filter((s) => {
      if (shopOwnershipFilter === 'mine' && !s.isMyShop) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        s.ownerEmail.toLowerCase().includes(q) ||
        s.joinCode.toLowerCase().includes(q)
      );
    });
  }, [shops, shopSearch, shopOwnershipFilter]);

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#16A34A] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-600">Checking admin authorization...</p>
        </div>
      </div>
    );
  }

  // Dedicated Admin Login Screen (only dhananjaya.m258@gmail.com)
  if (!adminUser) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
        <div className="max-w-lg w-full mx-auto bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs">
          <div className="flex items-center justify-between gap-4 pb-6 border-b border-slate-200">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-slate-900 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-slate-900 font-display">SmartStock Platform Admin</h1>
                <p className="text-xs text-slate-500">Private console · {ALLOWED_ADMIN_EMAIL}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onExitToShop}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Shop Login</span>
            </button>
          </div>

          <div className="mt-6 space-y-5">
            {authError && (
              <div role="alert" className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                {authError}
              </div>
            )}

            <button
              type="button"
              disabled={authSubmitting}
              onClick={() => void handleGoogleAdminLogin()}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {authSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4 text-emerald-400" />}
              <span>Sign In with Google ({ALLOWED_ADMIN_EMAIL})</span>
            </button>

            <div className="relative py-1">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-3 text-slate-500">
                  {!hasConfiguredPassword ? 'or set up your admin password' : 'or sign in with email & password'}
                </span>
              </div>
            </div>

            <form onSubmit={(e) => void handlePasswordSubmit(e)} className="space-y-4">
              {!hasConfiguredPassword && !envPasscodeActive && (
                <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  First-time setup: create a dedicated password (minimum 8 characters) for{' '}
                  <span className="font-mono font-semibold">{ALLOWED_ADMIN_EMAIL}</span>. Once saved, this setup locks.
                </div>
              )}

              <div>
                <label htmlFor="admin-email-input" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Authorized Admin Email
                </label>
                <input
                  id="admin-email-input"
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder={ALLOWED_ADMIN_EMAIL}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                />
              </div>

              {!hasConfiguredPassword && (
                <div>
                  <label htmlFor="admin-name-input" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Admin Name
                  </label>
                  <input
                    id="admin-name-input"
                    type="text"
                    required
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
              )}

              <div>
                <label htmlFor="admin-password-input" className="block text-sm font-medium text-slate-700 mb-1.5">
                  {hasConfiguredPassword ? 'Admin Password' : 'Create Admin Password (min 8 chars)'}
                </label>
                <input
                  id="admin-password-input"
                  type="password"
                  required
                  minLength={hasConfiguredPassword ? 1 : 8}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Enter password"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                />
              </div>

              {!hasConfiguredPassword && (
                <div>
                  <label htmlFor="admin-confirm-password-input" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Confirm Admin Password
                  </label>
                  <input
                    id="admin-confirm-password-input"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPasswordInput}
                    onChange={(e) => setConfirmPasswordInput(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full py-2.5 px-4 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {authSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
                <span>{hasConfiguredPassword ? 'Sign In as Admin' : 'Save Password & Sign In'}</span>
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* Top Bar Contract */}
      <header className="sticky top-0 z-20 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-slate-900 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="font-bold text-slate-900 whitespace-nowrap font-display">SmartStock</span>
            <span className="text-slate-300 hidden sm:inline">/</span>
            <span className="font-semibold text-slate-700 hidden sm:inline truncate">Admin Dashboard</span>
            <span className="text-slate-300 hidden md:inline">·</span>
            <span className="text-xs text-slate-500 hidden md:inline truncate font-mono">{adminUser.email}</span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setCreateMode('mine');
              setShowAddShopModal(true);
            }}
            className="px-3.5 py-2 bg-[#16A34A] hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Add My Shop</span>
          </button>
          <button
            type="button"
            onClick={onExitToShop}
            className="hidden sm:flex px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 items-center gap-1.5"
          >
            <Store className="w-4 h-4" />
            <span>Shop App</span>
          </button>
          <button
            type="button"
            onClick={() => void handleAdminLogout()}
            aria-label="Log Out Admin"
            className="px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:text-red-600 bg-white hover:bg-red-50 border border-slate-200 hover:border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Log Out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full min-w-0 mx-auto p-4 sm:p-6 space-y-6">
        {/* KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-medium text-slate-500">Registered Shops</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{stats?.totalShops ?? 0}</p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {stats?.myOwnShops ?? 0} owned by you · {stats?.totalOwners ?? 0}{' '}
              {(stats?.totalOwners ?? 0) === 1 ? 'owner' : 'owners'}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-medium text-slate-500">Total Logins Recorded</p>
            <p className="mt-1 text-2xl font-bold text-[#16A34A] tabular-nums">{stats?.totalLogins ?? 0}</p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">Owners, staff & admin sign-ins</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-medium text-slate-500">Total Logouts Recorded</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{stats?.totalLogouts ?? 0}</p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">Manual & auto inactivity sign-outs</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-medium text-slate-500">Active Staff Shifts</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{stats?.activeStaffShifts ?? 0}</p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">{stats?.totalEmployees ?? 0} total employees</p>
          </div>
        </div>

        {/* Navigation Segmented Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-full sm:w-auto"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'activity'}
              onClick={() => setActiveTab('activity')}
              className={`flex-1 sm:flex-initial px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 ${
                activeTab === 'activity' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Activity className="w-4 h-4 shrink-0" />
              <span>Login & Logout Activity</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'shops'}
              onClick={() => setActiveTab('shops')}
              className={`flex-1 sm:flex-initial px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 ${
                activeTab === 'shops' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Store className="w-4 h-4 shrink-0" />
              <span>Shops ({shops.length})</span>
            </button>
          </div>

          <button
            type="button"
            disabled={loadingData}
            onClick={() => void loadDashboardData()}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            <span>Refresh Data</span>
          </button>
        </div>

        {/* Tab 1: Login & Logout Activity */}
        {activeTab === 'activity' && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Who Logged In & Who Logged Out</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Private audit log visible only to {ALLOWED_ADMIN_EMAIL}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportEventsCsv}
                  disabled={events.length === 0}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  Export CSV
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                <div className="relative lg:col-span-2">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={eventSearch}
                    onChange={(e) => setEventSearch(e.target.value)}
                    placeholder="Search user, email, EMP ID, or shop..."
                    className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
                <select
                  aria-label="Filter by event type"
                  value={eventTypeFilter}
                  onChange={(e) => setEventTypeFilter(e.target.value)}
                  className="px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="all">All Events</option>
                  <option value="login">Logins Only</option>
                  <option value="logout">Logouts Only</option>
                  <option value="register">Registrations</option>
                  <option value="auto_logout">Auto-Logouts</option>
                  <option value="login_failed">Blocked / Failed</option>
                </select>
                <select
                  aria-label="Filter by role"
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className="px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="all">All Roles</option>
                  <option value="owner">Owners</option>
                  <option value="employee">Employees</option>
                  <option value="admin">Platform Admin</option>
                </select>
                <select
                  aria-label="Filter by shop"
                  value={shopFilter}
                  onChange={(e) => setShopFilter(e.target.value)}
                  className="px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="all">All Shops</option>
                  {shops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    aria-label="From date"
                    value={startDateFilter}
                    onChange={(e) => setStartDateFilter(e.target.value)}
                    className="w-full px-2 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  />
                  <input
                    type="date"
                    aria-label="To date"
                    value={endDateFilter}
                    onChange={(e) => setEndDateFilter(e.target.value)}
                    className="w-full px-2 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  />
                </div>
              </div>
            </div>

            {events.length === 0 ? (
              <div className="p-10 text-center">
                <LogIn className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="mt-2 text-sm font-semibold text-slate-700">No login or logout events match your filters</p>
                <p className="mt-1 text-xs text-slate-500">
                  Every owner, employee, and admin sign-in or sign-out will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4 whitespace-nowrap">Date & Time</th>
                      <th className="py-3 px-4 whitespace-nowrap">Event</th>
                      <th className="py-3 px-4 whitespace-nowrap">User</th>
                      <th className="py-3 px-4 whitespace-nowrap">Role</th>
                      <th className="py-3 px-4 whitespace-nowrap">Shop</th>
                      <th className="py-3 px-4 whitespace-nowrap">Method</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {events.map((ev) => {
                      const tone = formatEventLabel(ev.eventType);
                      return (
                        <tr key={ev.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-2.5 px-4 text-xs text-slate-600 font-mono tabular-nums whitespace-nowrap">
                            {formatTimestamp(ev.createdAt)}
                          </td>
                          <td className={`py-2.5 px-4 text-xs font-semibold whitespace-nowrap ${tone.toneClass}`}>
                            {tone.label}
                          </td>
                          <td className="py-2.5 px-4">
                            <p className="text-sm font-medium text-slate-900">{ev.actorName}</p>
                            <p className="text-xs text-slate-500 font-mono">
                              {[ev.actorEmail, ev.employeeCode].filter(Boolean).join(' · ') || 'No email'}
                            </p>
                          </td>
                          <td className="py-2.5 px-4 text-xs font-medium text-slate-700 capitalize whitespace-nowrap">
                            {ev.actorRole === 'admin' ? 'Platform Admin' : ev.actorRole}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                            {ev.shopName || 'Platform Console'}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-500 whitespace-nowrap">
                            {formatMethodLabel(ev.authMethod)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Tab 2: Shops Management (Add Own Shop & Delete Any Shop) */}
        {activeTab === 'shops' && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">All Shops Directory</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Create shops of your own ({ALLOWED_ADMIN_EMAIL}), open them directly, or delete any shop.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={shopSearch}
                    onChange={(e) => setShopSearch(e.target.value)}
                    placeholder="Search shops or owners..."
                    className="pl-9 pr-3 py-1.5 text-xs sm:text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setShopOwnershipFilter('all')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      shopOwnershipFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    All ({shops.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setShopOwnershipFilter('mine')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      shopOwnershipFilter === 'mine' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    My Own Shops ({shops.filter((s) => s.isMyShop).length})
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCreateMode('mine');
                    setShowAddShopModal(true);
                  }}
                  className="px-3.5 py-2 bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Shop</span>
                </button>
              </div>
            </div>

            {filteredShops.length === 0 ? (
              <div className="p-10 text-center">
                <Store className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="mt-2 text-sm font-semibold text-slate-700">No shops found</p>
                <p className="mt-1 text-xs text-slate-500">Create your own shop cleanly with empty inventory.</p>
                <button
                  type="button"
                  onClick={() => {
                    setCreateMode('mine');
                    setShowAddShopModal(true);
                  }}
                  className="mt-4 px-4 py-2 bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add My Shop</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4 whitespace-nowrap">Shop Name</th>
                      <th className="py-3 px-4 whitespace-nowrap">Owner</th>
                      <th className="py-3 px-4 whitespace-nowrap">Join Code</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Products · Staff</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Bills · Sales</th>
                      <th className="py-3 px-4 whitespace-nowrap">Created</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredShops.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-slate-900">
                            {s.name}
                            {s.isMyShop && (
                              <span className="ml-2 text-xs font-semibold text-[#16A34A]">· Yours</span>
                            )}
                          </p>
                          <p className="text-xs text-slate-500 truncate max-w-[240px]">
                            {[s.phone, s.address].filter(Boolean).join(' · ') || 'No phone/address'}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          <p className="text-sm font-medium text-slate-900">{s.ownerName}</p>
                          <p className="text-xs text-slate-500 font-mono">{s.ownerEmail}</p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void handleCopyJoinCode(s.joinCode)}
                            className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-slate-700 hover:text-slate-900"
                            title="Copy join code"
                          >
                            <span>{s.joinCode}</span>
                            {copiedJoinCode === s.joinCode ? (
                              <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-slate-400" />
                            )}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right text-xs text-slate-700 tabular-nums whitespace-nowrap">
                          {s.productCount} products · {s.employeeCount} staff
                        </td>
                        <td className="py-3 px-4 text-right text-xs text-slate-900 font-medium tabular-nums whitespace-nowrap">
                          {s.invoiceCount} bills · {formatCurrency(s.totalSales)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                          {s.createdAt.slice(0, 10)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {s.isMyShop && (
                              <button
                                type="button"
                                disabled={enteringShopId === s.id}
                                onClick={() => void handleEnterOwnShop(s.id)}
                                className="px-2.5 py-1.5 text-xs font-semibold text-[#16A34A] bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors inline-flex items-center gap-1 disabled:opacity-60"
                              >
                                {enteringShopId === s.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <ExternalLink className="w-3.5 h-3.5" />
                                )}
                                <span>Open Shop</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setShopToDelete(s)}
                              aria-label={`Delete ${s.name}`}
                              className="px-2.5 py-1.5 text-xs font-semibold text-red-600 bg-white hover:bg-red-50 border border-slate-200 hover:border-red-200 rounded-lg transition-colors inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </main>

      {/* Add Shop Modal */}
      {showAddShopModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Create New Shop</h3>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowAddShopModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCreateMode('mine')}
                className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors ${
                  createMode === 'mine' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                My Own Shop ({ALLOWED_ADMIN_EMAIL})
              </button>
              <button
                type="button"
                onClick={() => setCreateMode('other')}
                className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors ${
                  createMode === 'other' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Another Owner
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateShop(e)} className="space-y-3.5">
              <div>
                <label htmlFor="new-shop-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Shop Name *
                </label>
                <input
                  id="new-shop-name"
                  type="text"
                  required
                  value={newShopName}
                  onChange={(e) => setNewShopName(e.target.value)}
                  placeholder="Dhananjaya Mart"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-shop-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone
                  </label>
                  <input
                    id="new-shop-phone"
                    type="tel"
                    value={newShopPhone}
                    onChange={(e) => setNewShopPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
                <div>
                  <label htmlFor="new-shop-gstin" className="block text-xs font-semibold text-slate-700 mb-1">
                    GSTIN (optional)
                  </label>
                  <input
                    id="new-shop-gstin"
                    type="text"
                    value={newShopGstin}
                    onChange={(e) => setNewShopGstin(e.target.value)}
                    placeholder="27AABCU9603R1ZM"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="new-shop-address" className="block text-xs font-semibold text-slate-700 mb-1">
                  Address
                </label>
                <input
                  id="new-shop-address"
                  type="text"
                  value={newShopAddress}
                  onChange={(e) => setNewShopAddress(e.target.value)}
                  placeholder="Main Market Road"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
                />
              </div>

              {createMode === 'other' && (
                <div className="pt-2 border-t border-slate-200 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="new-owner-name" className="block text-xs font-semibold text-slate-700 mb-1">
                        Owner Name
                      </label>
                      <input
                        id="new-owner-name"
                        type="text"
                        value={newOwnerName}
                        onChange={(e) => setNewOwnerName(e.target.value)}
                        placeholder="Owner Name"
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="new-owner-email" className="block text-xs font-semibold text-slate-700 mb-1">
                        Owner Email *
                      </label>
                      <input
                        id="new-owner-email"
                        type="email"
                        required
                        value={newOwnerEmail}
                        onChange={(e) => setNewOwnerEmail(e.target.value)}
                        placeholder="owner@shop.com"
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="new-owner-password" className="block text-xs font-semibold text-slate-700 mb-1">
                      Owner Password (optional, min 6 chars)
                    </label>
                    <input
                      id="new-owner-password"
                      type="password"
                      minLength={6}
                      value={newOwnerPassword}
                      onChange={(e) => setNewOwnerPassword(e.target.value)}
                      placeholder="Set initial password"
                      className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              )}

              {createMode === 'mine' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
                  <input
                    type="checkbox"
                    checked={openAfterCreate}
                    onChange={(e) => setOpenAfterCreate(e.target.checked)}
                    className="rounded border-slate-300 text-[#16A34A] focus:ring-[#16A34A]"
                  />
                  <span>Open this shop workspace right after creating</span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddShopModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingShop}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#16A34A] hover:bg-emerald-700 rounded-lg flex items-center gap-1.5 disabled:opacity-60"
                >
                  {creatingShop ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>Create Shop</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Shop Confirmation Modal */}
      {shopToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Delete Shop Permanently?</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              You are about to delete <span className="font-semibold text-slate-900">{shopToDelete.name}</span> (owned
              by <span className="font-mono text-slate-900">{shopToDelete.ownerEmail}</span>). This removes{' '}
              <span className="tabular-nums font-semibold">{shopToDelete.productCount}</span> products,{' '}
              <span className="tabular-nums font-semibold">{shopToDelete.employeeCount}</span> employees, and{' '}
              <span className="tabular-nums font-semibold">{shopToDelete.invoiceCount}</span> bills. Login/logout audit
              history remains in your Admin log.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deletingShop}
                onClick={() => setShopToDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingShop}
                onClick={() => void handleDeleteShop()}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg flex items-center gap-1.5 disabled:opacity-60"
              >
                {deletingShop ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>Confirm Delete Shop</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
