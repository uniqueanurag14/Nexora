/**
 * Nexora Authentication Context
 * Manages authenticated session state, user identity, and notifications.
 */

import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, getAuthToken, setAuthToken } from '../services/api';
import { buildSseUrl } from '../config/apiConfig';
import { AppNotification, User } from '../types';

export interface AppBranding {
  appName: string;
  companyName: string;
  tagline: string;
}

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  activeRoles: string[];
  hasActiveRole: boolean;
  isSuperAdmin: boolean;
  branding: AppBranding;
  refreshBranding: () => Promise<void>;
  login: (email: string, password: string) => Promise<{ success: boolean; message: string }>;
  logout: () => Promise<void>;
  updateUser: (user: User) => void;
  refreshSession: (options?: { silent?: boolean }) => Promise<void>;
  notifications: AppNotification[];
  notify: (type: AppNotification['type'], message: string) => void;
  dismissNotification: (id: string) => void;
  hasPermission: (permissionCode: string) => boolean;
  hasAnyPermission: (permissionCodes: string[]) => boolean;
  hasMenu: (menuKey: string) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [branding, setBranding] = useState<AppBranding>({
    appName: 'Nexora',
    companyName: '',
    tagline: 'Enterprise Platform',
  });
  const hadAuthenticatedUserRef = useRef<boolean>(false);
  const bootstrapInFlightRef = useRef<Promise<void> | null>(null);
  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const recentNotificationsRef = useRef<Map<string, number>>(new Map());

  const activeRoles = useMemo<string[]>(() => {
    if (!user) return [];
    if (Array.isArray(user.active_roles)) {
      return user.active_roles.map((r) => String(r || '').trim()).filter(Boolean);
    }
    const raw = [user.role, ...(user.roles || [])].map((r) => String(r || '').trim()).filter(Boolean);
    return Array.from(new Set(raw));
  }, [user]);

  const hasActiveRole = useMemo<boolean>(() => {
    if (!user) return false;
    if (typeof user.has_active_role === 'boolean') return user.has_active_role;
    return activeRoles.length > 0;
  }, [user, activeRoles]);

  const isSuperAdmin = useMemo<boolean>(() => {
    if (!user || !hasActiveRole) return false;
    return activeRoles.includes('super_admin');
  }, [user, hasActiveRole, activeRoles]);

  const refreshBranding = async () => {
    try {
      const res = await api.getBranding();
      if (res.success && res.data) {
        setBranding({
          appName: res.data.app_name || 'Nexora',
          companyName: res.data.company_name || '',
          tagline: res.data.brand_tagline || 'Enterprise Platform',
        });
      }
    } catch {
      // Retain current branding state if request fails transiently
    }
  };

  const dismissNotification = (id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  };

  const notify = (type: AppNotification['type'], message: string) => {
    const trimmed = typeof message === 'string' ? message.trim() : '';
    if (!trimmed) return;

    const now = Date.now();
    const dedupKey = `${type}::${trimmed.toLowerCase()}`;
    const lastShown = recentNotificationsRef.current.get(dedupKey);
    if (lastShown && now - lastShown < 3000) {
      return;
    }
    recentNotificationsRef.current.set(dedupKey, now);
    if (recentNotificationsRef.current.size > 50) {
      for (const [k, ts] of recentNotificationsRef.current.entries()) {
        if (now - ts > 10000) recentNotificationsRef.current.delete(k);
      }
    }

    const id = Math.random().toString(36).substring(2, 9);
    const newNote: AppNotification = { id, type, message: trimmed, timestamp: now };
    setNotifications((prev) => {
      const withoutDup = prev.filter((n) => !(n.type === type && n.message.trim().toLowerCase() === trimmed.toLowerCase()));
      return [...withoutDup.slice(-4), newNote];
    });

    // Auto-dismiss non-blocking success & info alerts; keep error/warning until user clicks OK
    if (type === 'success' || type === 'info') {
      setTimeout(() => {
        dismissNotification(id);
      }, 4000);
    }
  };

  const refreshSession = async (options?: { silent?: boolean }) => {
    if (bootstrapInFlightRef.current) {
      return bootstrapInFlightRef.current;
    }

    const silent = Boolean(options?.silent);
    const run = (async () => {
      const existingToken = getAuthToken();
      if (!existingToken) {
        hadAuthenticatedUserRef.current = false;
        setUser(null);
        setIsLoading(false);
        return;
      }

      if (!silent) {
        setIsLoading(true);
      }
      try {
        const res = await api.getCurrentSession({ skipAuthExpiredEvent: true });
        if (res.success && res.data?.authenticated && res.data.user) {
          hadAuthenticatedUserRef.current = true;
          setUser(res.data.user);
        } else {
          hadAuthenticatedUserRef.current = false;
          setUser(null);
          setAuthToken(null);
        }
      } catch {
        if (!silent) {
          hadAuthenticatedUserRef.current = false;
          setUser(null);
          setAuthToken(null);
        }
      } finally {
        if (!silent) {
          setIsLoading(false);
        }
      }
    })();

    bootstrapInFlightRef.current = run;
    try {
      await run;
    } finally {
      bootstrapInFlightRef.current = null;
    }
  };

  useEffect(() => {
    refreshSession();
    refreshBranding();

    const handleBrandingUpdated = () => {
      refreshBranding();
    };

    // Central listener for mid-session token expiry (never hard-reloads the SPA)
    const handleExpired = (e: any) => {
      const wasAuthenticated = hadAuthenticatedUserRef.current;
      hadAuthenticatedUserRef.current = false;
      setUser(null);
      setAuthToken(null);

      if (wasAuthenticated) {
        const msg = e?.detail?.message || 'Your session has expired. Please log in again.';
        notify('warning', msg);
      }

      if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
        try {
          const url = new URL(window.location.href);
          url.pathname = '/login';
          url.searchParams.set('route', '/login');
          window.history.replaceState(
            {},
            '',
            url.pathname + (url.searchParams.toString() ? `?${url.searchParams.toString()}` : '')
          );
        } catch {
          // React state (user = null) already renders LoginPage without reloading the page
        }
      }
    };

    window.addEventListener('auth:expired', handleExpired);
    window.addEventListener('branding:updated', handleBrandingUpdated);
    return () => {
      window.removeEventListener('auth:expired', handleExpired);
      window.removeEventListener('branding:updated', handleBrandingUpdated);
    };
  }, []);

  // Subscribe to real-time RBAC_UPDATED broadcasts so role/menu/permission edits take effect immediately
  useEffect(() => {
    if (!user?.id || typeof EventSource === 'undefined') return;
    const token = getAuthToken();
    if (!token) return;

    let closed = false;
    let source: EventSource | null = null;
    try {
      source = new EventSource(buildSseUrl('/events', token));
      source.onmessage = (event) => {
        if (closed || !event.data) return;
        try {
          const payload = JSON.parse(event.data);
          if (payload?.type !== 'RBAC_UPDATED') return;
          const current = userRef.current;
          if (!current) return;
          const affectsUser =
            (payload.user_id && Number(payload.user_id) === Number(current.id)) ||
            (payload.role_code &&
              [current.role, ...(current.roles || []), ...(current.active_roles || [])]
                .filter(Boolean)
                .includes(String(payload.role_code))) ||
            (!payload.user_id && !payload.role_code);
          if (affectsUser) {
            void refreshSession({ silent: true }).then(() => {
              window.dispatchEvent(new CustomEvent('nexora:rbac-updated'));
            });
          }
        } catch {
          // Ignore non-JSON heartbeat payloads
        }
      };
    } catch {
      // EventSource unavailable
    }

    return () => {
      closed = true;
      source?.close();
    };
  }, [user?.id]);

  const login = async (email: string, password: string) => {
    const res = await api.login(email, password);
    if (res.success && res.data) {
      setAuthToken(res.data.access_token);
      hadAuthenticatedUserRef.current = true;
      setUser(res.data.user);
      notify('success', `Welcome back, ${res.data.user.name}!`);
      return { success: true, message: res.message };
    }
    return { success: false, message: res.message || 'Login failed.' };
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      hadAuthenticatedUserRef.current = false;
      setUser(null);
      setAuthToken(null);
      if (typeof window !== 'undefined') {
        try {
          window.history.replaceState({}, '', '/login');
        } catch {
          // Ignore sandboxed origin history errors
        }
      }
      notify('info', 'You have been safely signed out.');
    }
  };

  const updateUser = (updatedUser: User) => {
    setUser((prev) => (prev ? { ...prev, ...updatedUser } : updatedUser));
  };

  const hasPermission = (permissionCode: string): boolean => {
    if (!user || !hasActiveRole || !permissionCode) return false;
    if (isSuperAdmin) return true;
    const perms = user.permissions;
    if (!Array.isArray(perms) || perms.length === 0) return false;
    if (perms.includes('*') || perms.includes(permissionCode)) return true;
    if (permissionCode.endsWith('.edit') && perms.includes(permissionCode.replace('.edit', '.update'))) return true;
    if (permissionCode.endsWith('.update') && perms.includes(permissionCode.replace('.update', '.edit'))) return true;
    if (permissionCode.startsWith('settings.') && permissionCode.endsWith('.view') && perms.includes('settings.view')) {
      return true;
    }
    if (permissionCode.startsWith('settings.') && permissionCode.endsWith('.edit') && perms.includes('settings.edit')) {
      return true;
    }
    return false;
  };

  const hasAnyPermission = (permissionCodes: string[]): boolean => {
    if (!Array.isArray(permissionCodes) || permissionCodes.length === 0) return false;
    return permissionCodes.some((code) => hasPermission(code));
  };

  const hasMenu = (menuKey: string): boolean => {
    if (!user || !menuKey) return false;
    if (menuKey === 'my_profile' || menuKey === 'change_password') return true;
    if (!hasActiveRole) return false;
    if (isSuperAdmin) return true;
    if (!Array.isArray(user.menus)) return false;
    return user.menus.includes('*') || user.menus.includes(menuKey);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        activeRoles,
        hasActiveRole,
        isSuperAdmin,
        branding,
        refreshBranding,
        login,
        logout,
        updateUser,
        refreshSession,
        notifications,
        notify,
        dismissNotification,
        hasPermission,
        hasAnyPermission,
        hasMenu,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
