export const artifactReferenceDefaults = {
  schemaVersion: 1, artifactId: null, versionId: null, presentationId: null,
  layout: 'card', display: 'code-and-results', codeCollapsed: true,
};

export const dashboardDefaults = { schemaVersion: 1, provider: 'tableau', url: '', dashboardId: '', title: '', caption: '', height: 540, fallback: null };

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const isArtifactReference = (value: any) => value && ['artifactId', 'versionId', 'presentationId'].every(key => typeof value[key] === 'string' && uuid.test(value[key]));
export function validateArtifactNode(type: string, attrs: any) {
  const reference = isArtifactReference;
  if (attrs?.schemaVersion !== 1) throw new Error('Unsupported note artifact schema version');
  if (type === 'dashboardEmbed') {
    if (!['tableau','superset'].includes(attrs.provider) || typeof attrs.title !== 'string' || !attrs.title.trim() || attrs.title.length > 200 ||
      typeof attrs.caption !== 'string' || attrs.caption.length > 500 || !Number.isInteger(attrs.height) || attrs.height < 240 || attrs.height > 1000 ||
      typeof attrs.dashboardId !== 'string' || attrs.provider === 'superset' && !uuid.test(attrs.dashboardId) ||
      typeof attrs.url !== 'string' || !/^https:\/\//.test(attrs.url) || attrs.url.length > 2000 || attrs.fallback && !reference(attrs.fallback)) throw new Error('Invalid dashboard settings');
  } else if (!reference(attrs) || !['card','inline'].includes(attrs.layout) ||
    attrs.display !== undefined && !['code-and-results','results-only','code-only'].includes(attrs.display) ||
    attrs.codeCollapsed !== undefined && typeof attrs.codeCollapsed !== 'boolean') throw new Error('Invalid artifact reference');
}
