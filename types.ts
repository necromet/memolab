export type OAuthProvider = 'github' | 'google';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  hasPassword?: boolean;
}

export interface AuthState {
  loading: boolean;
  authenticated: boolean;
  setupRequired: boolean;
  allowRegistration: boolean;
  oauthProviders: OAuthProvider[];
  oauthSignupAllowed: boolean;
  demoEditorEnabled: boolean;
  user: PublicUser | null;
}

export type Mode = 'notes' | 'database' | 'storage';

export interface DatabaseConnection {
  id: string;
  name: string;
  host: string;
  port: number;
  database: string;
  user: string;
  ssl?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface DatabaseConnectionInput {
  name: string;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl?: boolean;
}

export interface QueryResult {
  columns: string[];
  rows: any[][];
  rowCount: number;
  executionTime: number;
  error?: string;
}

export interface ColumnInfo {
  name: string;
  dataType: string;
  isNullable: boolean;
  isPrimaryKey: boolean;
  columnDefault: string | null;
  characterMaximumLength: number | null;
  foreignKey?: { refTable: string; refColumn: string };
}

export interface TableInfo {
  schema: string;
  name: string;
  type: 'table' | 'view';
  columns: ColumnInfo[];
  rowCount?: number | null;
}

export interface SchemaInfo {
  schemas: string[];
  tables: TableInfo[];
}

export type NoteBlockType =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bullet_list'
  | 'numbered_list'
  | 'todo'
  | 'toggle'
  | 'code'
  | 'callout'
  | 'quote'
  | 'divider'
  | 'image';

export interface NoteBlock {
  id: string;
  type: NoteBlockType;
  content: string;
  props?: {
    checked?: boolean;
    language?: string;
    emoji?: string;
    icon?: string;
    collapsed?: boolean;
    imageUrl?: string;
    caption?: string;
    level?: number;
  };
  children?: NoteBlock[];
}

export interface TipTapDocument {
  type: 'doc';
  content: TipTapNode[];
}

export interface TipTapNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TipTapNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
}

export interface Note {
  id: string;
  title: string;
  icon: string;
  iconColor?: string | null;
  coverUrl?: string;
  parentId?: string | null;
  sortOrder: number;
  blocks: NoteBlock[] | TipTapDocument;
  isFavorite: boolean;
  portfolioKind?: 'project' | 'article';
  portfolioProjectKey?: string | null;
  portfolioMetadata?: import('@memolab/config').PortfolioMetadata;
  publishedSlug?: string | null;
  hasUnpublishedChanges?: boolean;
  projectRootId?: string | null;
  isPublished?: boolean;
  slug?: string | null;
  summary?: string | null;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  children?: Note[];
}

export type NoteSummary = Pick<Note,
  'id' | 'title' | 'icon' | 'iconColor' | 'parentId' | 'sortOrder' |
  'isFavorite' | 'isPublished' | 'portfolioKind' | 'projectRootId'
> & {
  supporting: boolean;
  category?: import('@memolab/config').PortfolioCategory | null;
  tags?: string[];
  children: NoteSummary[];
};

export interface NoteLinkedPublicationReview {
  revision: number;
  pages: {
    id: string;
    title: string;
    updatedAt: string;
    included: boolean;
    changed: boolean;
    assetsChanged: boolean;
    files: { title: string; preview: boolean; download: 'none' | 'selected' | 'original' }[];
    dashboardCount: number;
    unavailable: number;
  }[];
  removed: string[];
}

export interface NoteLinkedPublicationSelection {
  expectedPublicationRevision: number;
  pages: { id: string; updatedAt: string }[];
}

export interface NoteProjectOutline {
  revision: number;
  changed: boolean;
  entries: (import('@memolab/config').ProjectPageEntry & {
    title: string;
    status: string;
    eligible: boolean;
    reachable: boolean;
  })[];
  active: { childId: string; parentId: string; title: string; reachable: boolean }[];
  visibleIds: string[];
}

export type CsvColumnDataType = 'text' | 'integer' | 'decimal' | 'boolean' | 'date';

export interface DataProjectStatus {
  enabled: boolean;
  configured: boolean;
  migrated: boolean;
  storageEnabled: boolean;
  storageSchemaReady: boolean;
  storageWorkerReady: boolean;
  code?: string;
  error?: string;
  limits: {
    maxCsvBytes: number;
    maxCsvRows: number;
    maxCsvColumns: number;
    maxFieldChars: number;
    previewSampleRows: number;
    queryMaxRows: number;
    queryTimeoutMs: number;
  };
}

export interface DataProject {
  id: string;
  displayName: string;
  description: string;
  schemaName: string;
  provisioningState: 'provisioning' | 'ready' | 'failed';
  provisioningError: string | null;
  datasetCount: number;
  viewCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DataProjectDataset {
  id: string;
  projectId: string;
  tableName: string;
  displayName: string;
  columns: Array<{ name: string; type: CsvColumnDataType; nullable: boolean }>;
  rowCount: number;
  sourceFileId: string;
  sourceFileName: string;
  sourceSha256: string;
  sourceSize: number;
  importId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DataProjectImport {
  id: string;
  projectId: string;
  sourceMode: 'upload' | 'storage';
  fileName: string;
  fileSize: number;
  storageFileId: string | null;
  storageUploadId: string | null;
  sourceSha256: string | null;
  state: 'uploading' | 'storing' | 'uploaded' | 'importing' | 'ready' | 'failed' | 'cancelled';
  receivedBytes: number;
  tableName: string | null;
  displayName: string | null;
  datasetId: string | null;
  rowCount: number | null;
  error: string | null;
  errorRow: number | null;
  errorColumn: string | null;
  canRetryUpload: boolean;
  canRetryCommit: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CsvProposedColumn {
  sourceIndex: number;
  sourceName: string;
  columnName: string;
  type: CsvColumnDataType;
  nullable: boolean;
  emptyCount: number;
  warnings: string[];
}

export interface CsvPreview {
  importId: string;
  fileId: string;
  fileName: string;
  fileSize: number;
  sourceSha256: string | null;
  headers: string[];
  columns: CsvProposedColumn[];
  sampleRows: string[][];
  totalDataRows: number;
  truncatedSample: boolean;
  warnings: string[];
  emptyHandlingSummary: string;
}

export interface CsvImportColumnMapping {
  sourceIndex: number;
  sourceName: string;
  columnName: string;
  type: CsvColumnDataType;
  nullable: boolean;
}

export interface SavedDataView {
  id: string;
  projectId: string;
  displayName: string;
  physicalName: string;
  sql: string;
  columns: Array<{ name: string; dataType?: string; dataTypeId?: number }>;
  revision: number;
  status: 'staging' | 'ready' | 'failed';
  createdAt: string;
  updatedAt: string;
}

export interface NotesDataViewProjectGroup {
  id: string;
  displayName: string;
  views: Array<{
    id: string;
    projectId: string;
    displayName: string;
    columns: Array<{ name: string; dataType?: string }>;
    revision: number;
    updatedAt: string;
  }>;
}

export interface ManagedViewStatusResult {
  exists: boolean;
  projectId?: string;
  projectName?: string;
  viewId?: string;
  viewName?: string;
  revision?: number;
}

export interface ManagedViewRefreshResult {
  projectId: string;
  projectName: string;
  viewId: string;
  viewName: string;
  viewRevision: number;
  columns: string[];
  rows: any[][];
  rowCount: number;
  truncated: boolean;
  executionTime: number;
  refreshedAt: string;
}

export interface NotesDataProjectGroup {
  id: string;
  displayName: string;
  datasets: Array<{
    id: string;
    tableName: string;
    displayName: string;
    rowCount: number;
    columns: Array<{ name: string; type: string; pgType: string; nullable: boolean }>;
    updatedAt: string;
  }>;
  views: Array<{
    id: string;
    displayName: string;
    revision: number;
    columns: Array<{ name: string; dataType?: string }>;
    updatedAt: string;
  }>;
}

export interface NoteDataProjectQueryResult {
  projectId: string;
  projectName: string;
  columns: string[];
  rows: any[][];
  rowCount: number;
  truncated: boolean;
  executionTime: number;
  refreshedAt: string;
}
