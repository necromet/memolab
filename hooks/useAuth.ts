import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { authSession } from '../lib/auth/authSession';
import type { AuthState, PublicUser } from '../types';

async function postJson<T>(url: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : `Request failed (HTTP ${response.status})`);
  }
  return data as T;
}

export function useAuth(): AuthState & {
  refresh: () => Promise<AuthState>;
  setup: (input: { username: string; password: string; displayName?: string }) => Promise<PublicUser>;
  login: (input: { username: string; password: string }) => Promise<PublicUser>;
  register: (input: { username: string; password: string; displayName?: string }) => Promise<PublicUser>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
} {
  const state = useSyncExternalStore(
    authSession.subscribe,
    authSession.getSnapshot,
    authSession.getSnapshot,
  );

  useEffect(() => {
    void authSession.refresh();
  }, []);

  const refresh = useCallback(() => authSession.refresh(), []);

  const setup = useCallback(async (input: { username: string; password: string; displayName?: string }) => {
    const data = await postJson<{ user: PublicUser; allowRegistration?: boolean }>('/api/auth/setup', input);
    authSession.setAuthenticated(data.user, data.allowRegistration);
    return data.user;
  }, []);

  const login = useCallback(async (input: { username: string; password: string }) => {
    const data = await postJson<{ user: PublicUser; allowRegistration?: boolean }>('/api/auth/login', input);
    authSession.setAuthenticated(data.user, data.allowRegistration);
    return data.user;
  }, []);

  const register = useCallback(async (input: { username: string; password: string; displayName?: string }) => {
    const data = await postJson<{ user: PublicUser; allowRegistration?: boolean }>('/api/auth/register', input);
    authSession.setAuthenticated(data.user, data.allowRegistration);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    await postJson('/api/auth/logout');
    authSession.clearSession(false);
  }, []);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    await postJson('/api/auth/change-password', { currentPassword, newPassword });
  }, []);

  return {
    ...state,
    refresh,
    setup,
    login,
    register,
    logout,
    changePassword,
  };
}
