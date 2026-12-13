import { StorageError } from '../storage/config';

const configuredOrigin = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash ? url.origin : null;
  } catch { return null; }
};

export const tableauOrigins = () => (process.env.NOTE_TABLEAU_ORIGINS || '').split(',').map(value => configuredOrigin(value.trim())).filter((value): value is string => !!value);
export const supersetOrigin = () => configuredOrigin(process.env.NOTE_SUPERSET_ORIGIN || '');
export const dashboardOrigins = () => [...tableauOrigins(), supersetOrigin()].filter((value): value is string => !!value);

function supersetDashboards(): Record<string, string[]> {
  try {
    const values = JSON.parse(process.env.NOTE_SUPERSET_DASHBOARDS || '{}');
    return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string[]] => { const [key, rules] = entry; return /^[\da-f-]{36}$/i.test(key) && Array.isArray(rules) && rules.every(rule => typeof rule === 'string'); }));
  } catch { return {}; }
}

export function dashboardConfiguration() {
  return { enabled: process.env.NOTE_DASHBOARDS_ENABLED === 'true', tableau: tableauOrigins(), superset: supersetOrigin(), supersetIds: Object.keys(supersetDashboards()) };
}

export function dashboardDescriptor(attrs: any, { editing = false }: { editing?: boolean } = {}) {
  const config = dashboardConfiguration();
  let url;
  try { url = new URL(attrs.url); } catch { throw new StorageError('dashboard_url', 'Enter a valid HTTPS dashboard URL.', 400); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new StorageError('dashboard_url', 'Enter a valid HTTPS dashboard URL.', 400);
  const isTableau = attrs.provider === 'tableau';
  if (isTableau && !/^\/(?:t\/[\w.-]+\/)?views\/[^/]+\/[^/]+\/?$/.test(url.pathname) ||
    !isTableau && !/^\/superset\/dashboard\/[\w-]+\/?$/.test(url.pathname)) throw new StorageError('dashboard_url', 'Use a supported dashboard path on the provider host.', 400);
  url.search = '';
  url.hash = '';
  const allowed = config.enabled && (isTableau ? config.tableau.includes(url.origin) : config.superset === url.origin && Object.hasOwn(supersetDashboards(), attrs.dashboardId));
  if (editing && !allowed) throw new StorageError('dashboard_config', 'This dashboard is not enabled for Memo.', 503);
  return { provider: attrs.provider, title: attrs.title, caption: attrs.caption, height: attrs.height, url: url.href, live: allowed,
    ...(!isTableau && { dashboardId: attrs.dashboardId, domain: url.origin }) };
}

export async function guestToken(attrs: any) {
  const dashboard = dashboardDescriptor(attrs);
  const username = process.env.NOTE_SUPERSET_USERNAME;
  const password = process.env.NOTE_SUPERSET_PASSWORD;
  if (!dashboard.live || dashboard.provider !== 'superset' || !username || !password) {
    throw new StorageError('dashboard_unavailable', 'Live dashboard is unavailable.', 503);
  }
  const request = async (path: string, body: unknown, token?: string) => {
    const response = await fetch(dashboard.domain! + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new StorageError('dashboard_provider', 'Superset could not authorize the live dashboard.', 503);
    return response.json();
  };
  const session = await request('/api/v1/security/login', { username, password, provider: 'db', refresh: false });
  if (typeof session.access_token !== 'string') throw new StorageError('dashboard_provider', 'Superset login was unavailable.', 503);
  const { token } = await request('/api/v1/security/guest_token/', {
    user: { username: 'memolab-reader' }, resources: [{ type: 'dashboard', id: dashboard.dashboardId }],
    rls: supersetDashboards()[dashboard.dashboardId].map(clause => ({ clause })),
  }, session.access_token);
  if (typeof token !== 'string') throw new StorageError('dashboard_provider', 'Superset did not issue a guest token.', 503);
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    const now = Date.now() / 1000;
    if (!Number.isFinite(payload.exp) || payload.exp <= now || payload.exp > now + 300) throw new Error('Token lifetime');
  } catch {
    throw new StorageError('dashboard_token_expiry', 'Configure Superset guest tokens to expire within five minutes.', 503);
  }
  return token;
}

export const dashboardPath = (noteId: string, blockId: string, revision?: number) => revision
  ? `/api/public/notes/${encodeURIComponent(noteId)}/dashboards/${revision}/${encodeURIComponent(blockId)}`
  : `/api/notes/${encodeURIComponent(noteId)}/dashboards/${encodeURIComponent(blockId)}`;

export function publicDashboard(attrs: any, tokenUrl: string, fallbackUrl?: string) {
  return { ...dashboardDescriptor(attrs), tokenUrl, fallbackUrl };
}

export function dashboardBlocks(document: any) {
  if (typeof document === 'string') document = JSON.parse(document);
  const result: any[] = [];
  const visit = (node: any) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== 'object') return;
    if (node.type === 'dashboardEmbed') result.push(node.attrs);
    if (node.content) visit(node.content);
  };
  visit(document);
  return result;
}
