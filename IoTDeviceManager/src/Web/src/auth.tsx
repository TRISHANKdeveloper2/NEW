import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { HubConnection, HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { api, setCsrfToken } from './api';
import {
  applyThemePreferences,
  DEFAULT_PREFERENCES,
  loadCachedPreferences,
  UserPreferences,
} from './theme';

export interface RoleSummary {
  id: string;
  code: string;
  name: string;
}

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  phone?: string | null;
  preferences?: UserPreferences;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  isSuperAdmin: boolean;
  dataScope?: string;
  allResourcesScope: boolean;
  roles: RoleSummary[];
  permissions: string[];
  siteIds: string[];
  brokerIds: number[];
  deviceIds: number[];
  csrfToken?: string | null;
}

export interface RuntimeFlags {
  readOnly: boolean;
  ingestionEnabled: boolean;
  simulatorsEnabled: boolean;
  realCommandsEnabled: boolean;
  commandTimeoutSeconds: number;
}

interface AuthContextValue {
  user: AuthUser | null;
  runtime: RuntimeFlags | null;
  preferences: UserPreferences;
  loading: boolean;
  hub: HubConnection | null;
  hasPerm: (key: string) => boolean;
  refresh: () => Promise<void>;
  setSessionUser: (u: AuthUser) => void;
  updatePreferences: (next: UserPreferences) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [runtime, setRuntime] = useState<RuntimeFlags | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences>(
    () => loadCachedPreferences() ?? DEFAULT_PREFERENCES,
  );
  const [loading, setLoading] = useState(true);
  const [hub, setHub] = useState<HubConnection | null>(null);

  // Apply theme immediately whenever preferences change
  useEffect(() => {
    applyThemePreferences(preferences);
  }, [preferences]);

  const refresh = useCallback(async () => {
    try {
      const res = await api.get<{ user: AuthUser; runtime: RuntimeFlags }>('/api/v1/auth/me');
      setUser(res.user);
      setRuntime(res.runtime);
      if (res.user.csrfToken) setCsrfToken(res.user.csrfToken);
      if (res.user.preferences) {
        const merged = { ...DEFAULT_PREFERENCES, ...res.user.preferences };
        setPreferences(merged);
        applyThemePreferences(merged);
      }
    } catch {
      setUser(null);
      setRuntime(null);
      setCsrfToken(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Connect SignalR strictly while authenticated
  useEffect(() => {
    if (!user) {
      setHub((prev) => {
        if (prev) void prev.stop();
        return null;
      });
      return;
    }

    const conn = new HubConnectionBuilder()
      .withUrl('/hubs/iot', { withCredentials: true })
      .withAutomaticReconnect([1000, 3000, 7000, 15000])
      .configureLogging(LogLevel.Warning)
      .build();

    conn.start().catch(() => {
      // Automatic retry handles transient failures
    });
    setHub(conn);

    return () => {
      void conn.stop();
    };
  }, [user]);

  const setSessionUser = useCallback((u: AuthUser) => {
    setUser(u);
    if (u.csrfToken) setCsrfToken(u.csrfToken);
    if (u.preferences) {
      const merged = { ...DEFAULT_PREFERENCES, ...u.preferences };
      setPreferences(merged);
      applyThemePreferences(merged);
    }
    void refresh();
  }, [refresh]);

  const updatePreferences = useCallback(async (next: UserPreferences) => {
    setPreferences(next);
    applyThemePreferences(next);
    const res = await api.put<{ preferences: UserPreferences }>('/api/v1/auth/preferences', next);
    if (res?.preferences) {
      const merged = { ...DEFAULT_PREFERENCES, ...res.preferences };
      setPreferences(merged);
      applyThemePreferences(merged);
      setUser((prev) => (prev ? { ...prev, preferences: merged } : prev));
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/api/v1/auth/logout');
    } catch {
      // ignore
    }
    setUser(null);
    setCsrfToken(null);
  }, []);

  const hasPerm = useCallback(
    (key: string) => {
      if (!user) return false;
      if (user.isSuperAdmin) return true;
      return user.permissions.includes(key);
    },
    [user],
  );

  return (
    <AuthContext.Provider value={{ user, runtime, preferences, loading, hub, hasPerm, refresh, setSessionUser, updatePreferences, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
