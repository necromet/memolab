import type { AuthState, PublicUser } from '../../types';

let state: AuthState = {
  loading: true,
  authenticated: false,
  setupRequired: false,
  allowRegistration: false,
  oauthProviders: [],
  oauthSignupAllowed: false,
  demoEditorEnabled: false,
  user: null,
};

let version = 0;
const listeners = new Set<() => void>();
let inFlightRefresh: Promise<AuthState> | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function setState(next: AuthState) {
  state = next;
  version++;
  notify();
}

export const authSession = {
  getSnapshot(): AuthState {
    return state;
  },
  getVersion(): number {
    return version;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  async refresh(): Promise<AuthState> {
    if (inFlightRefresh) return inFlightRefresh;
    inFlightRefresh = (async () => {
      try {
        const res = await fetch('/api/auth/me', { cache: 'no-store', credentials: 'same-origin' });
        if (!res.ok) throw new Error('Failed to check session');
        const data = await res.json();
        const next: AuthState = {
          loading: false,
          authenticated: Boolean(data.authenticated),
          setupRequired: Boolean(data.setupRequired),
          allowRegistration: Boolean(data.allowRegistration),
          oauthProviders: Array.isArray(data.oauthProviders) ? data.oauthProviders : [],
          oauthSignupAllowed: Boolean(data.oauthSignupAllowed),
          demoEditorEnabled: Boolean(data.demoEditorEnabled),
          user: data.user || null,
        };
        setState(next);
        return next;
      } catch {
        const next: AuthState = { ...state, loading: false };
        setState(next);
        return next;
      } finally {
        inFlightRefresh = null;
      }
    })();
    return inFlightRefresh;
  },
  setAuthenticated(user: PublicUser, allowRegistration = state.allowRegistration) {
    setState({
      loading: false,
      authenticated: true,
      setupRequired: false,
      allowRegistration,
      oauthProviders: state.oauthProviders,
      oauthSignupAllowed: state.oauthSignupAllowed,
      demoEditorEnabled: state.demoEditorEnabled,
      user,
    });
  },
  clearSession(setupRequired = state.setupRequired) {
    setState({
      loading: false,
      authenticated: false,
      setupRequired,
      allowRegistration: state.allowRegistration,
      oauthProviders: state.oauthProviders,
      oauthSignupAllowed: state.oauthSignupAllowed,
      demoEditorEnabled: state.demoEditorEnabled,
      user: null,
    });
  },
};
