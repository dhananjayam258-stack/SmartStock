import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useToast } from '../context/ToastContext';
import type { NotificationItem } from '../types/smartstock';

interface NotificationsPageProps {
  onUpdated?: () => void;
}

export function NotificationsPage({ onUpdated }: NotificationsPageProps) {
  const { showToast } = useToast();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [loading, setLoading] = useState(true);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>('/api/notifications');
      setNotifications(res.notifications);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load notifications.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const handleMarkRead = async (id: string) => {
    try {
      await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
      onUpdated?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update notification.', 'error');
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      showToast('All notifications marked as read.');
      onUpdated?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to mark all read.', 'error');
    }
  };

  const visible = filterMode === 'unread' ? notifications.filter((n) => !n.isRead) : notifications;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Notifications &amp; Operational Alerts</h1>
          <p className="text-sm text-slate-500 mt-1">
            Automated alerts for low stock, out-of-stock items, pending payments, staff logins, and financial changes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-slate-300 rounded-lg overflow-hidden bg-white">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-3 py-2 text-xs font-semibold ${
                filterMode === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('unread')}
              className={`px-3 py-2 text-xs font-semibold ${
                filterMode === 'unread' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Unread
            </button>
          </div>
          <button
            type="button"
            onClick={() => void loadNotifications()}
            className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleMarkAllRead()}
            disabled={notifications.every((n) => n.isRead)}
            className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-white bg-[#16A34A] hover:bg-emerald-700 rounded-lg disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <CheckCheck className="w-4 h-4" />
            Mark All Read
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading alerts...</div>
        ) : visible.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Bell className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-700">No notifications to display</p>
            <p className="text-xs text-slate-500">
              Alerts appear automatically when stock runs low, staff sign in, or key financial updates occur.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {visible.map((n) => (
              <div
                key={n.id}
                className={`p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                  n.isRead ? 'bg-white' : 'bg-emerald-50/40'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`font-semibold uppercase tracking-wider ${
                        n.severity === 'critical'
                          ? 'text-red-600'
                          : n.severity === 'warning'
                          ? 'text-amber-700'
                          : 'text-[#16A34A]'
                      }`}
                    >
                      {n.eventType}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-slate-500">
                      {new Date(n.createdAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{n.title}</h3>
                  <p className="text-sm text-slate-600">{n.message}</p>
                </div>

                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => void handleMarkRead(n.id)}
                    className="px-3 py-1.5 text-xs font-semibold text-[#16A34A] border border-emerald-300 bg-white rounded-lg hover:bg-emerald-50 whitespace-nowrap self-start sm:self-center"
                  >
                    Mark as Read
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
