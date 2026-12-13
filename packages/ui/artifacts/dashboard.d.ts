import type { ReactNode } from 'react';

export interface DashboardData {
  provider: 'tableau' | 'superset';
  title: string;
  url: string;
  caption?: string;
  height?: number;
  live?: boolean;
  dashboardId?: string;
  domain?: string;
  tokenUrl?: string | null;
}

export function DashboardPreview(props: { data: DashboardData; fallback?: ReactNode; checking?: boolean }): ReactNode;
