import React, { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/AuthScreen';
import { Layout, type NavKey } from './components/Layout';
import { apiRequest } from './lib/api';
import type { NotificationItem } from './types/smartstock';

import { DashboardPage } from './pages/DashboardPage';
import { BillingPOSPage } from './pages/BillingPOSPage';
import { InventoryPage } from './pages/InventoryPage';
import { CustomersPage } from './pages/CustomersPage';
import { PurchasesSuppliersPage } from './pages/PurchasesSuppliersPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { FinancePage } from './pages/FinancePage';
import { TransactionsPage } from './pages/TransactionsPage';
import { EmployeesPage } from './pages/EmployeesPage';
import { TimeLogsPage } from './pages/TimeLogsPage';
import { ReportsPage } from './pages/ReportsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminPortal } from './pages/AdminPortal';

function SmartStockShell({ onOpenAdmin }: { onOpenAdmin: () => void }) {
  const { user, loading, hasPermission } = useAuth();
  const [activeNav, setActiveNav] = useState<NavKey>('dashboard');
  const [unreadCount, setUnreadCount] = useState(0);

  const fetchUnreadCount = useCallback(async () => {
    if (!user) {
      setUnreadCount(0);
      return;
    }
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>('/api/notifications');
      setUnreadCount(res.notifications.filter((n) => !n.isRead).length);
    } catch {
      // Ignore background badge refresh failures
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setActiveNav('dashboard');
      setUnreadCount(0);
      return;
    }
    void fetchUnreadCount();
  }, [user, fetchUnreadCount]);

  useEffect(() => {
    if (user) {
      void fetchUnreadCount();
    }
  }, [activeNav, user, fetchUnreadCount]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#16A34A] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-600">Loading SmartStock workspace...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onOpenAdmin={onOpenAdmin} />;
  }

  const isOwner = user.role === 'owner';

  const canAccessNav = (nav: NavKey): boolean => {
    switch (nav) {
      case 'dashboard':
      case 'timelogs':
      case 'notifications':
        return true;
      case 'pos':
        return isOwner || hasPermission('can_bill');
      case 'inventory':
        return isOwner || hasPermission('can_view_inventory');
      case 'customers':
        return isOwner || hasPermission('can_manage_customers') || hasPermission('can_record_payments');
      case 'transactions':
        return isOwner || hasPermission('can_view_own_sales') || hasPermission('can_view_reports');
      case 'reports':
        return isOwner || hasPermission('can_view_reports');
      case 'purchases':
      case 'expenses':
      case 'finance':
      case 'employees':
      case 'settings':
        return isOwner;
      default:
        return false;
    }
  };

  const resolvedNav: NavKey = canAccessNav(activeNav) ? activeNav : 'dashboard';

  const renderPage = () => {
    switch (resolvedNav) {
      case 'dashboard':
        return <DashboardPage onNavigate={setActiveNav} />;
      case 'pos':
        return <BillingPOSPage />;
      case 'inventory':
        return <InventoryPage />;
      case 'customers':
        return <CustomersPage />;
      case 'purchases':
        return <PurchasesSuppliersPage />;
      case 'expenses':
        return <ExpensesPage />;
      case 'finance':
        return <FinancePage />;
      case 'transactions':
        return <TransactionsPage onDataChanged={fetchUnreadCount} />;
      case 'employees':
        return <EmployeesPage />;
      case 'timelogs':
        return <TimeLogsPage />;
      case 'reports':
        return <ReportsPage />;
      case 'notifications':
        return <NotificationsPage onUpdated={fetchUnreadCount} />;
      case 'settings':
        return <SettingsPage onDataChanged={fetchUnreadCount} />;
      default:
        return <DashboardPage onNavigate={setActiveNav} />;
    }
  };

  return (
    <Layout
      activeNav={resolvedNav}
      onNavigate={setActiveNav}
      unreadNotifications={unreadCount}
      onOpenAdmin={onOpenAdmin}
    >
      {renderPage()}
    </Layout>
  );
}

export default function App() {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigatePath = useCallback((nextPath: string) => {
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
  }, []);

  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');

  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          {isAdminRoute ? (
            <AdminPortal onExitToShop={() => navigatePath('/')} />
          ) : (
            <SmartStockShell onOpenAdmin={() => navigatePath('/admin')} />
          )}
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
