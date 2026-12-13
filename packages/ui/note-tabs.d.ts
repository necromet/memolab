import type { ReactNode } from 'react';

export const NOTE_TAB_REVEAL: string;
export const NOTE_TOGGLE_REVEAL: string;
export function noteTabDomIds(prefix: string, id: string): { tab: string; panel: string };
export function revealNoteTarget(target: HTMLElement, visit: (target: HTMLElement) => void): void;

export function NoteTabBar(props: {
  tabs: { id: string; title: string }[];
  activeId?: string;
  prefix: string;
  onActivate: (id: string) => void;
  onEnterPanel?: (id: string) => void;
  actions?: ReactNode;
}): ReactNode;
