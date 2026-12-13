import { useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { labSession } from './labSession';

export function LabSessionProvider({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const stopSession = labSession.mount();
    return () => {
      stopSession();
    };
  }, []);
  return children;
}

export function useLabSession() {
  return useSyncExternalStore(labSession.subscribe, labSession.getSnapshot, labSession.getSnapshot);
}
