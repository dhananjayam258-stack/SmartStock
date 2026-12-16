import React, { useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  Clock,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Store,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export type NavKey =
  | 'dashboard'
  | 'pos'
  | 'inventory'
  | 'customers'
  | 'purchases'
  | 'expenses'
  | 'finance'
  | 'transactions'
  | 'employees'
  | 'timelogs'
  | 'reports'
  | 'notifications'
  | 'settings';

interface NavItem {
  key: NavKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  visible: boolean;
}

interface LayoutProps {
  activeNav: NavKey;
  onNavigate: (nav: NavKey) => void;
  unreadNotifications: number;
  onOpenAdmin?: () => void;
  children: React.ReactNode;
}

export function Layout({ activeNav, onNavigate, unreadNotifications, onOpenAdmin, children }: LayoutProps) {
  const { user, shop, logout, hasPermission } = useAuth();
  const { showToast } = useToast();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = async () => {
    setMobileOpen(false);
    await logout();
    showToast(
      user?.role === 'employee' ? 'Shift ended and logged out.' : 'Logged out successfully.',
      'info'
    );
  };

  if (!user || !shop) return null;

  const isOwner = user.role === 'owner';
  const isPlatformAdminOwner = isOwner && user.email?.toLowerCase() === 'dhananjaya.m258@gmail.com';

  const allNavItems: NavItem[] = [
    {
      key: 'dashboard',
      label: isOwner ? 'Business Overview' : 'My Workspace',
      icon: LayoutDashboard,
      visible: true,
    },
    {
      key: 'pos',
      label: 'Billing & POS',
      icon: ShoppingBag,
      visible: isOwner || hasPermission('can_bill'),
    },
    {
      key: 'inventory',
      label: 'Inventory',
      icon: Package,
      visible: isOwner || hasPermission('can_view_inventory'),
    },
    {
      key: 'customers',
      label: 'Customers',
      icon: Users,
      visible: isOwner || hasPermission('can_manage_customers') || hasPermission('can_record_payments'),
    },
    {
      key: 'purchases',
      label: 'Purchases & Suppliers',
      icon: Truck,
      visible: isOwner,
    },
    {
      key: 'expenses',
      label: 'Expenses',
      icon: Receipt,
      visible: isOwner,
    },
    {
      key: 'finance',
      label: 'Finance & Money',
      icon: Wallet,
      visible: isOwner,
    },
    {
      key: 'transactions',
      label: 'All Transactions',
      icon: ArrowLeftRight,
      visible: isOwner || hasPermission('can_view_own_sales') || hasPermission('can_view_reports'),
    },
    {
      key: 'employees',
      label: 'Employees',
      icon: CreditCard,
      visible: isOwner,
    },
    {
      key: 'timelogs',
      label: isOwner ? 'Time & Activity Logs' : 'My Activity & Shifts',
      icon: Clock,
      visible: true,
    },
    {
      key: 'reports',
      label: 'Reports & Analytics',
      icon: BarChart3,
      visible: isOwner || hasPermission('can_view_reports'),
    },
    {
      key: 'notifications',
      label: 'Notifications',
      icon: Bell,
      visible: true,
    },
    {
      key: 'settings',
      label: 'Settings',
      icon: Settings,
      visible: isOwner,
    },
  ];
  const navItems = allNavItems.filter((item) => item.visible);

  const activeLabel = navItems.find((i) => i.key === activeNav)?.label || 'Dashboard';

  const handleSelectNav = (key: NavKey) => {
    onNavigate(key);
    setMobileOpen(false);
  };

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {shop.logoUrl ? (
            <img
              src={shop.logoUrl}
              alt={shop.name}
              className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-8 h-8 rounded-lg bg-[#16A34A] flex items-center justify-center shrink-0">
              <Store className="w-4 h-4 text-white" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 truncate font-display">SmartStock</p>
            <p className="text-xs text-slate-500 truncate">{shop.name}</p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => handleSelectNav(item.key)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm rounded-lg transition-colors text-left whitespace-nowrap ${
                isActive
                  ? 'bg-emerald-50 text-[#16A34A] font-semibold'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-medium'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#16A34A]' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {item.key === 'notifications' && unreadNotifications > 0 && (
                <span className="text-xs font-mono font-semibold text-red-600 tabular-nums">
                  {unreadNotifications}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 shrink-0 space-y-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900 truncate">{user.name}</p>
          <p className="text-xs text-slate-500 truncate">
            {isOwner ? 'Shop Owner' : `Employee · ${user.employeeCode}`}
          </p>
        </div>
        {isPlatformAdminOwner && onOpenAdmin && (
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onOpenAdmin();
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
          >
            <ShieldCheck className="w-4 h-4 shrink-0 text-[#16A34A]" />
            <span>Admin Dashboard</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => void handleLogout()}
          aria-label="Sign out"
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 hover:text-red-600 bg-slate-50 hover:bg-red-50 border border-slate-200 hover:border-red-200 rounded-lg transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Log Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 fixed inset-y-0 left-0 z-30">{SidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-full z-50">{SidebarContent}</aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-16 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline truncate">{shop.name}</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {(isOwner || hasPermission('can_bill')) && activeNav !== 'pos' && (
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="px-3.5 py-2 bg-[#16A34A] hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>New Bill</span>
              </button>
            )}
            <button
              type="button"
              aria-label="View notifications"
              onClick={() => onNavigate('notifications')}
              className="relative p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
            >
              <Bell className="w-5 h-5" />
              {unreadNotifications > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono font-semibold flex items-center justify-center">
                  {unreadNotifications > 99 ? '99+' : unreadNotifications}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              aria-label="Log Out"
              title="Log Out"
              className="px-2.5 sm:px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:text-red-600 bg-white hover:bg-red-50 border border-slate-200 hover:border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Log Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
