export type LabMode = 'notes';
export type AgentRoute = 'notes';
export type NativeAgentMode = AgentRoute;
export type AgentCapability =
  | 'notes.read'
  | 'notes.propose_update'
  | 'notes.search'
  | 'notes.stage_patch'
  | 'notes.writing_guide'
  | 'notes.search_images'
  | 'notes.import_image'
  | 'notes.generate_image'
  | 'notes.create'
  | 'notes.rename'
  | 'notes.move';

export const AGENT_CONNECTION_ROUTES: Readonly<Record<AgentRoute, { label: string; apiPrefix: string }>>;
export const AGENT_CAPABILITIES: Readonly<
  Record<
    AgentCapability,
    { mode: AgentRoute; label: string; effect: 'read' | 'draft' | 'write' | 'execute' | 'navigate'; scope: 'resource' | 'collection' }
  >
>;
export const APP_PATHS: Readonly<{ notes: string; public: string; settings: string; login: string }>;
export const LAB_PATHS: Readonly<Record<'notes' | 'database' | 'storage', string>>;
export const LAB_MODES: readonly LabMode[];

export function safeReturnPath(path: unknown): string | null;
export function safeLabReturnPath(path: unknown): string | null;
export function labModeFromPath(pathname?: string | null): 'notes' | 'database' | 'storage' | null;
export function defaultPublicOrigin(): string;
export function portfolioEntryUrl(slug: string, origin?: string, username?: string): string;
export function portfolioLinkedEntryPath(parentPath: string, childId: string): string;
export function portfolioEntryPath(entry: PublicPortfolioEntry): string | null;
export function portfolioSourceFile(slug?: string): Readonly<{ filename: string; url: string }> | null;

export type PortfolioCategory =
  | 'analytics'
  | 'data-engineering'
  | 'machine-learning'
  | 'software'
  | 'research'
  | 'finance'
  | 'product'
  | 'guides'
  | 'design'
  | 'general';
export type PortfolioResourceType = 'notebook' | 'dashboard' | 'dataset' | 'documentation' | 'reproducibility';
export type PortfolioReadingFont = 'portfolio-default' | 'sans' | 'serif' | 'inter' | 'lora';

export const PORTFOLIO_CATEGORIES: Readonly<Record<PortfolioCategory, string>>;
export const PORTFOLIO_RESOURCE_LABELS: Readonly<Record<PortfolioResourceType, string>>;
export const PORTFOLIO_READING_FONTS: Readonly<Record<PortfolioReadingFont, string>>;

export function isPortfolioReadingFont(value: unknown): value is PortfolioReadingFont;

export interface PortfolioMetadata {
  category?: PortfolioCategory;
  resources?: { type: PortfolioResourceType; url: string }[];
  reproducibility?: string;
  tags?: string[];
  languages?: string[];
  technologies?: string[];
  githubLink?: string;
  demoUrl?: string;
  role?: string;
  period?: string;
  status?: string;
  featured?: boolean;
  projectName?: string;
  supporting?: boolean;
  listed?: boolean;
  readingFont?: PortfolioReadingFont;
}

export interface PublicPortfolioAuthor {
  username: string;
  displayName: string;
}

export interface PublicPortfolioEntry extends PortfolioMetadata {
  id: string;
  kind: 'project' | 'article';
  title: string;
  summary?: string;
  slug?: string;
  canonicalPath?: string;
  author?: PublicPortfolioAuthor;
  projectKey?: string;
  coverUrl?: string;
  icon?: string;
  iconColor?: string;
  logo?: string;
  publishedAt?: string;
  updatedAt?: string;
  starCount?: number;
  starsWeek?: number;
  starsMonth?: number;
  starred?: boolean;
  blocks?: unknown;
}

export function validatePortfolioMetadata(value?: unknown): PortfolioMetadata;
export function isPublicPortfolioEntry(value: unknown): value is PublicPortfolioEntry;
export function isListedPortfolioEntry(value: { kind?: 'project' | 'article'; listed?: boolean; supporting?: boolean }): boolean;

export interface ProjectPageEntry {
  childId: string;
  parentId: string;
  visibility: 'show' | 'link';
}
export interface ProjectPageLink {
  id: string;
  title: string;
  canonicalPath: string;
}
export interface ProjectPageNode extends ProjectPageLink {
  children: ProjectPageNode[];
}
export interface ProjectNavigation {
  root: ProjectPageLink;
  nodes: ProjectPageNode[];
  currentId: string;
  breadcrumbs: ProjectPageLink[];
}

export function noteVideoSource(value: unknown): { kind: 'embed' | 'file'; provider: string; src: string } | null;
export function nativeResourcePath(mode: LabMode, id: string): string;

export interface TitleFormatOptions {
  maxItemLength?: number;
}
export function formatDocumentTitle(
  segments: (string | null | undefined)[] | string | null | undefined,
  appName?: string | null,
  options?: TitleFormatOptions
): string;
