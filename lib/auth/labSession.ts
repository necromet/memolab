import { authSession } from './authSession';

export type PollKey = 'runs' | 'notes' | 'database' | 'storage';

export interface LabSessionSnapshot {
  scope: string;
  generation: number;
  epoch: number;
  visible: boolean;
  foreground: boolean;
  grants: ReadonlySet<string>;
  rejections: ReadonlyMap<string, 'checking' | 'recovering' | 'rejected'>;
}

const listeners = new Set<() => void>();
const rejections = new Map<string, 'checking' | 'recovering' | 'rejected'>();
let generation = 1;
let epoch = 1;
let lastAuthenticated = authSession.getSnapshot().authenticated;
let lastUserId = authSession.getSnapshot().user?.id || '';

function computeSnapshot(): LabSessionSnapshot {
  const auth = authSession.getSnapshot();
  const visible = typeof document === 'undefined' ? true : document.visibilityState !== 'hidden';
  const foreground = visible && (typeof document === 'undefined' || !document.hasFocus || document.hasFocus());
  const grants = auth.authenticated ? new Set(['notes', 'database', 'storage']) : new Set<string>();
  return {
    scope: auth.user ? `user:${auth.user.id}` : 'anonymous',
    generation,
    epoch,
    visible,
    foreground,
    grants,
    rejections: new Map(rejections),
  };
}

let snapshot = computeSnapshot();

function updateSnapshot() {
  const auth = authSession.getSnapshot();
  const nextUserId = auth.user?.id || '';
  if (auth.authenticated !== lastAuthenticated || nextUserId !== lastUserId) {
    lastAuthenticated = auth.authenticated;
    lastUserId = nextUserId;
    generation++;
    epoch++;
    rejections.clear();
  }
  snapshot = computeSnapshot();
  for (const listener of listeners) listener();
}

export interface LabSession {
  getSnapshot(): LabSessionSnapshot;
  subscribe(listener: () => void): () => void;
  mount(): () => void;
  shows(mode: string): boolean;
  showsAssistant(mode: string): boolean;
  admits(key: PollKey): boolean;
  acceptsDenial(reqGen: number, reqEpoch: number): boolean;
  reject(key: PollKey, status: number, reqGen: number, reqEpoch: number): void;
  accept(key: PollKey): void;
}

export const labSession: LabSession = {
  getSnapshot() {
    return snapshot;
  },
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  mount() {
    const unsubAuth = authSession.subscribe(updateSnapshot);
    const onVisibility = () => updateSnapshot();
    const onOnline = () => {
      epoch++;
      rejections.clear();
      updateSnapshot();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onVisibility);
      window.addEventListener('online', onOnline);
    }
    updateSnapshot();
    return () => {
      unsubAuth();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onVisibility);
        window.removeEventListener('online', onOnline);
      }
    };
  },
  shows(mode) {
    return snapshot.grants.has(mode);
  },
  showsAssistant(mode) {
    return mode === 'notes' && snapshot.grants.has('notes');
  },
  admits(key) {
    if (key === 'runs') return snapshot.grants.size > 0;
    return snapshot.grants.has(key);
  },
  acceptsDenial(reqGen, reqEpoch) {
    return reqGen === generation && reqEpoch === epoch;
  },
  reject(key, status, reqGen, reqEpoch) {
    if (reqGen !== generation || reqEpoch !== epoch) return;
    if (status === 401) {
      rejections.set(key, 'rejected');
      void authSession.refresh();
    } else {
      rejections.set(key, 'checking');
    }
    updateSnapshot();
  },
  accept(key) {
    if (rejections.has(key)) {
      rejections.delete(key);
      updateSnapshot();
    }
  },
};

export function retryAfter(header: string | null): number {
  if (!header) return 0;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(60_000, seconds * 1000);
  const dateMs = Date.parse(header);
  return Number.isFinite(dateMs) ? Math.max(0, Math.min(60_000, dateMs - Date.now())) : 0;
}

export function timerDelay(targetTimestampMs: number): number {
  if (!targetTimestampMs) return 0;
  return Math.max(0, targetTimestampMs - Date.now());
}
