import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { apiRequest } from '../lib/api';
import { auth, googleAuthProvider } from '../lib/firebase';
import type {
  AuthSessionResponse,
  AuthUser,
  EmployeePermissions,
  ShopInfo,
  ShopSettings,
} from '../types/smartstock';

interface AuthContextValue {
  user: AuthUser | null;
  shop: ShopInfo | null;
  settings: ShopSettings | null;
  loading: boolean;
  refreshSession: () => Promise<void>;
  registerOwner: (data: {
    ownerName: string;
    email: string;
    password: string;
    shopName: string;
    address: string;
    phone: string;
    gstin: string;
  }) => Promise<void>;
  loginOwner: (email: string, password: string) => Promise<void>;
  loginOwnerWithGoogle: (shopName?: string) => Promise<void>;
  loginEmployeeWithPin: (data: { joinCode: string; employeeName: string; pin: string }) => Promise<void>;
  loginEmployeeWithPassword: (data: { employeeId: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (perm: keyof EmployeePermissions) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [shop, setShop] = useState<ShopInfo | null>(null);
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const applySession = useCallback((res: AuthSessionResponse | null) => {
    if (!res) {
      setUser(null);
      setShop(null);
      setSettings(null);
      return;
    }
    setUser(res.user);
    setShop(res.shop);
    setSettings(res.settings);
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const res = await apiRequest<AuthSessionResponse & { authenticated?: boolean }>('/api/auth/session');
      if (res.authenticated === false || !res.user) {
        applySession(null);
      } else {
        applySession(res);
      }
    } catch {
      applySession(null);
    } finally {
      setLoading(false);
    }
  }, [applySession]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const registerOwner = async (data: {
    ownerName: string;
    email: string;
    password: string;
    shopName: string;
    address: string;
    phone: string;
    gstin: string;
  }) => {
    const res = await apiRequest<AuthSessionResponse>('/api/auth/owner/register', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    applySession(res);
  };

  const loginOwner = async (email: string, password: string) => {
    const res = await apiRequest<AuthSessionResponse>('/api/auth/owner/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    applySession(res);
  };

  const loginOwnerWithGoogle = async (shopName?: string) => {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    const idToken = await cred.user.getIdToken();
    const res = await apiRequest<AuthSessionResponse>('/api/auth/owner/google', {
      method: 'POST',
      body: JSON.stringify({ idToken, shopName }),
    });
    applySession(res);
  };

  const loginEmployeeWithPin = async (data: { joinCode: string; employeeName: string; pin: string }) => {
    const res = await apiRequest<AuthSessionResponse>('/api/auth/employee/login', {
      method: 'POST',
      body: JSON.stringify({ mode: 'pin', ...data }),
    });
    applySession(res);
  };

  const loginEmployeeWithPassword = async (data: { employeeId: string; password: string }) => {
    const res = await apiRequest<AuthSessionResponse>('/api/auth/employee/login', {
      method: 'POST',
      body: JSON.stringify({ mode: 'password', ...data }),
    });
    applySession(res);
  };

  const logout = async () => {
    try {
      await Promise.allSettled([
        apiRequest('/api/auth/logout', { method: 'POST' }),
        signOut(auth),
      ]);
    } finally {
      applySession(null);
    }
  };

  const hasPermission = useCallback(
    (perm: keyof EmployeePermissions) => {
      if (!user) return false;
      if (user.role === 'owner') return true;
      return Boolean(user.permissions?.[perm]);
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        shop,
        settings,
        loading,
        refreshSession,
        registerOwner,
        loginOwner,
        loginOwnerWithGoogle,
        loginEmployeeWithPin,
        loginEmployeeWithPassword,
        logout,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
