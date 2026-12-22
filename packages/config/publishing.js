export const PORTFOLIO_CATEGORIES = Object.freeze({
  analytics: 'Analytics',
  'data-engineering': 'Data engineering',
  'machine-learning': 'Machine learning',
  software: 'Software',
  research: 'Research',
  finance: 'Finance',
  product: 'Product',
  guides: 'Guides',
  design: 'Design',
  general: 'General',
});

export const PORTFOLIO_RESOURCE_LABELS = Object.freeze({
  notebook: 'Notebook',
  dashboard: 'Dashboard',
  dataset: 'Dataset',
  documentation: 'Documentation',
  reproducibility: 'Reproducibility instructions',
});

export const PORTFOLIO_READING_FONTS = Object.freeze({
  'portfolio-default': 'Published default',
  sans: 'System sans serif',
  serif: 'System serif',
  inter: 'Inter',
  lora: 'Lora',
});

export function isPortfolioReadingFont(value) {
  return typeof value === 'string' && Object.hasOwn(PORTFOLIO_READING_FONTS, value);
}

export function portfolioSourceFile() {
  return null;
}

export function defaultPublicOrigin() {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  if (typeof process !== 'undefined' && process.env?.PUBLIC_ORIGIN) {
    return process.env.PUBLIC_ORIGIN;
  }
  const port = (typeof process !== 'undefined' && process.env?.SERVER_PORT) || '3101';
  return `http://localhost:${port}`;
}

export function portfolioEntryUrl(slug, origin = defaultPublicOrigin(), username = '') {
  const path = username
    ? `/p/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`
    : `/p/${encodeURIComponent(slug)}`;
  return new URL(path, origin).href;
}

export function portfolioEntryPath(entry) {
  return entry?.canonicalPath || null;
}

export function portfolioLinkedEntryPath(parentPath, childId) {
  return `${parentPath}/linked/${encodeURIComponent(childId)}`;
}

export function validatePortfolioMetadata(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid publishing metadata');
  const result = {};
  if (value.relatedProject !== undefined && value.relatedProject !== '') {
    throw new Error("Each project has one article. Edit the project's memo directly instead of linking another article.");
  }
  for (const key of ['tags', 'languages', 'technologies']) {
    if (value[key] === undefined) continue;
    if (!Array.isArray(value[key]) || value[key].length > 30 || value[key].some(item => typeof item !== 'string' || item.length > 80)) {
      throw new Error(`Invalid ${key}`);
    }
    result[key] = [...new Set(value[key].map(item => item.trim()).filter(Boolean))];
  }
  for (const key of ['githubLink', 'demoUrl', 'projectName', 'role', 'period', 'status']) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== 'string' || value[key].length > 500) throw new Error(`Invalid ${key}`);
    result[key] = value[key].trim();
    if (['githubLink', 'demoUrl'].includes(key) && result[key]) {
      let url;
      try { url = new URL(result[key]); } catch { throw new Error(`${key} must be an HTTPS URL`); }
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error(`${key} must be an HTTPS URL`);
      if (key === 'githubLink' && url.hostname !== 'github.com') throw new Error('Source link must use github.com');
    }
  }
  if (value.category !== undefined) {
    if (typeof value.category !== 'string' || !Object.hasOwn(PORTFOLIO_CATEGORIES, value.category)) {
      throw new Error('Select a valid category');
    }
    result.category = value.category;
  }
  if (value.readingFont !== undefined) {
    if (!isPortfolioReadingFont(value.readingFont)) throw new Error('Select a valid reading font');
    result.readingFont = value.readingFont;
  }
  if (value.reproducibility !== undefined) {
    if (typeof value.reproducibility !== 'string' || value.reproducibility.length > 4000) {
      throw new Error('Reproducibility instructions must be at most 4,000 characters');
    }
    result.reproducibility = value.reproducibility.trim();
  }
  if (value.resources !== undefined) {
    if (!Array.isArray(value.resources) || value.resources.length > 15) throw new Error('Invalid resources');
    result.resources = value.resources.map(item => {
      if (!item || typeof item.type !== 'string' || !Object.hasOwn(PORTFOLIO_RESOURCE_LABELS, item.type) || typeof item.url !== 'string' || item.url.length > 2000) {
        throw new Error('Invalid resource');
      }
      let url;
      try { url = new URL(item.url); } catch { throw new Error('Resource links must use HTTPS'); }
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Resource links must use HTTPS');
      return { type: item.type, url: url.href };
    });
  }
  for (const key of ['featured', 'supporting', 'listed']) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== 'boolean') throw new Error(`Invalid ${key} setting`);
    result[key] = value[key];
  }
  return result;
}

export function isPublicPortfolioEntry(value) {
  if (!value || typeof value !== 'object' || !['project', 'article'].includes(value.kind)
    || typeof value.id !== 'string' || typeof value.title !== 'string') return false;
  if (!value.canonicalPath) return true;
  const legacyPath = `/p/${encodeURIComponent(value.slug)}`;
  if (value.canonicalPath === legacyPath) return true;
  if (value.author?.username) {
    return value.canonicalPath === `/p/${encodeURIComponent(value.author.username)}/${encodeURIComponent(value.slug)}`;
  }
  return /^\/p\/[^/]+\/[^/]+$/.test(value.canonicalPath);
}

export function isListedPortfolioEntry(entry) {
  return entry.kind === 'project' ? entry.listed !== false : !entry.supporting;
}

/** Only recognized video providers or direct HTTPS MP4/WebM files. */
export function noteVideoSource(value) {
  if (typeof value !== 'string' || /[\s\\]/.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtube-nocookie.com'].includes(host)) {
    const id = host === 'youtu.be' ? url.pathname.slice(1) : url.searchParams.get('v') || url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)$/)?.[1];
    return /^[\w-]{11}$/.test(id || '') ? { kind: 'embed', provider: 'YouTube', src: `https://www.youtube-nocookie.com/embed/${id}` } : null;
  }
  if (['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(host)) {
    const id = url.pathname.match(/^\/(?:video\/)?(\d+)$/)?.[1];
    return id ? { kind: 'embed', provider: 'Vimeo', src: `https://player.vimeo.com/video/${id}` } : null;
  }
  return /\.(mp4|webm)$/i.test(url.pathname) ? { kind: 'file', provider: 'Video', src: url.href } : null;
}
