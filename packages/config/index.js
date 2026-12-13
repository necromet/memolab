export {
  PORTFOLIO_CATEGORIES,
  PORTFOLIO_RESOURCE_LABELS,
  PORTFOLIO_READING_FONTS,
  isPortfolioReadingFont,
  portfolioEntryUrl,
  portfolioEntryPath,
  portfolioLinkedEntryPath,
  portfolioSourceFile,
  validatePortfolioMetadata,
  isPublicPortfolioEntry,
  isListedPortfolioEntry,
  noteVideoSource,
  defaultPublicOrigin,
} from './publishing.js';

export const APP_PATHS = Object.freeze({
  notes: '/notes',
  public: '/p',
  settings: '/settings',
  login: '/login',
});

// Compatibility constants for Memolab routes and capabilities
export const LAB_PATHS = Object.freeze({
  notes: '/notes',
  database: '/settings',
  storage: '/settings',
});

export function labModeFromPath(pathname) {
  if (typeof pathname !== 'string') return null;
  if (pathname === '/notes' || pathname.startsWith('/notes/')) return 'notes';
  if (pathname === '/settings' || pathname.startsWith('/settings/')) return 'database';
  return null;
}

export function safeReturnPath(path) {
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    /[\\\s]/.test(path) ||
    Array.from(path).some(char => char.charCodeAt(0) < 32)
  ) {
    return null;
  }
  if (
    path === '/' ||
    path === '/notes' ||
    path.startsWith('/notes/') ||
    path === '/settings' ||
    path === '/storage' ||
    path.startsWith('/storage/')
  ) {
    return path;
  }
  return null;
}

export const safeLabReturnPath = safeReturnPath;

export const LAB_MODES = Object.freeze(['notes']);

export const AGENT_CONNECTION_ROUTES = Object.freeze({
  notes: { label: 'Memo', apiPrefix: '/api/notes' },
});

const capability = (mode, label, effect = 'read', scope = 'resource') =>
  Object.freeze({ mode, label, effect, scope });

export const AGENT_CAPABILITIES = Object.freeze({
  'notes.read': capability('notes', 'Read memo blocks', 'read', 'resource'),
  'notes.propose_update': capability('notes', 'Propose memo blocks', 'write', 'resource'),
  'notes.search': capability('notes', 'Search workspace memos', 'read', 'collection'),
  'notes.stage_patch': capability('notes', 'Edit memo blocks and formatting', 'draft', 'resource'),
  'notes.writing_guide': capability('notes', 'Read Memo writing guide', 'read', 'collection'),
  'notes.search_images': capability('notes', 'Search memo images', 'read', 'resource'),
  'notes.import_image': capability('notes', 'Import memo image', 'write', 'resource'),
  'notes.generate_image': capability('notes', 'Generate memo image', 'execute', 'resource'),
  'notes.create': capability('notes', 'Create memo', 'write', 'collection'),
  'notes.rename': capability('notes', 'Rename memo', 'write', 'resource'),
  'notes.move': capability('notes', 'Move memo', 'write', 'resource'),
});

export function nativeResourcePath(mode, id) {
  if (mode !== 'notes' || typeof id !== 'string' || !/^[\w.-]+$/.test(id)) {
    throw new Error('Invalid memo resource');
  }
  return `/notes/${encodeURIComponent(id)}`;
}

export function formatDocumentTitle(segments, appName = 'Memolab', options = {}) {
  const maxLength = options.maxItemLength ?? 55;
  const parts = (Array.isArray(segments) ? segments : [segments])
    .filter(segment => typeof segment === 'string' && segment.trim().length > 0)
    .map(segment => {
      const clean = segment.trim();
      return clean.length > maxLength ? `${clean.slice(0, maxLength)}…` : clean;
    });

  if (appName && typeof appName === 'string' && appName.trim().length > 0) {
    parts.push(appName.trim());
  }
  return parts.join(' - ');
}
