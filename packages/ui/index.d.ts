import type { ReactNode, HTMLAttributes, ButtonHTMLAttributes } from 'react';
export { Tooltip } from './tooltip';

export function SiteLinks(props: { currentSite?: 'workspace' | 'public'; publicOrigin?: string; workspaceOrigin?: string; className?: string }): ReactNode;
export function SiteFooter(props: HTMLAttributes<HTMLElement> & { children?: ReactNode }): ReactNode;
export function ThemeToggle(props: ButtonHTMLAttributes<HTMLButtonElement> & { theme: 'light' | 'dark'; onToggle: () => void; children?: ReactNode }): ReactNode;
