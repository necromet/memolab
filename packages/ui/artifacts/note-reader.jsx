import React, { lazy, Suspense, useMemo } from 'react';
import { defaultPublicOrigin } from '@memolab/config';
import { ArtifactCard, ArtifactStatus, createArtifactSource } from './index.jsx';

const Dashboard = lazy(() => import('./dashboard.jsx').then(module => ({ default: module.DashboardPreview })));

function publicUrl(value, resource = 'artifacts') {
  if (typeof value !== 'string') return null;
  const pattern = new RegExp(`^/api/public/notes/[^/]+/(?:${resource}/[0-9]+|linked/[0-9]+/[^/]+/${resource})/[^/]+${resource === 'dashboards' ? '/token' : ''}$`);
  if (value.startsWith('/') && pattern.test(value)) return value;
  try {
    const url = new URL(value);
    const currentOrigin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : defaultPublicOrigin();
    return url.origin === currentOrigin && !url.username && !url.password && pattern.test(url.pathname) ? url.href : null;
  } catch { return null; }
}

export default function ReaderArtifact({ type, attrs }) {
  const url = publicUrl(type === 'dashboardEmbed' ? attrs.fallbackUrl : attrs.previewUrl);
  const source = useMemo(() => createArtifactSource(url), [url]);
  if (type !== 'dashboardEmbed') return <ArtifactCard source={source} layout={attrs.layout} />;
  if (typeof attrs.url !== 'string' || !attrs.url.startsWith('https://')) return <ArtifactStatus>Dashboard unavailable.</ArtifactStatus>;
  const tokenUrl = publicUrl(attrs.tokenUrl, 'dashboards');
  return <Suspense fallback={<ArtifactStatus>Loading dashboard preview…</ArtifactStatus>}>
    <Dashboard data={{ ...attrs, tokenUrl, live: attrs.live && (attrs.provider === 'tableau' || !!tokenUrl) }}
      fallback={source ? <ArtifactCard source={source} layout="inline" /> : undefined} />
  </Suspense>;
}
