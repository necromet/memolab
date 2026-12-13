import { extractSqlTableReferences, sanitizeTableIdentifier } from './noteDag';
import { isDelimitedDataset } from '../datasetStorage';
import { detectDatasetFormat } from './noteDatasetStore';

const INTERNAL_CATALOG_PREFIXES = ['pg_', 'duckdb_', 'sqlite_', 'pragma_', 'information_schema'];

const MISSING_TABLE_PATTERNS = [
  /Catalog Error:\s*Table with name\s+["`]?([a-zA-Z0-9_.-]+)["`]?\s+does not exist/i,
  /Table with name\s+["`]?([a-zA-Z0-9_.-]+)["`]?\s+does not exist/i,
  /Referenced table\s+["`]?([a-zA-Z0-9_.-]+)["`]?\s+not found/i,
];

export interface MissingDuckDbTableDiagnostic {
  tableName: string;
  rawMessage: string;
  suggestedTables: string[];
}

export interface AttachableDatasetArtifact {
  blockId: string;
  artifactId: string;
  versionId: string;
  fileName: string;
  tableName: string;
  byteSize: number;
}

function isInternalCatalogName(name: string): boolean {
  const lower = name.toLowerCase();
  return INTERNAL_CATALOG_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function similarityScore(a: string, b: string): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  if (left === right) return 100;
  if (left.includes(right) || right.includes(left)) return 80;
  const leftTokens = new Set(left.split(/[^a-z0-9]+/).filter(Boolean));
  const rightTokens = new Set(right.split(/[^a-z0-9]+/).filter(Boolean));
  let overlap = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) overlap += 1;
  }
  return overlap * 20;
}

/**
 * Parses DuckDB's missing-table Catalog Error, stripping unhelpful internal
 * catalog hints like `Did you mean "pg_database"?` and ranking real user tables.
 */
export function parseMissingDuckDbTableError(
  message: string | null | undefined,
  availableTables: ReadonlyArray<{ name: string }> = [],
): MissingDuckDbTableDiagnostic | null {
  if (!message) return null;
  let tableName = '';
  for (const pattern of MISSING_TABLE_PATTERNS) {
    const match = message.match(pattern);
    if (match?.[1]) {
      tableName = match[1].trim();
      break;
    }
  }
  if (!tableName) return null;

  const realTables = availableTables
    .map((tbl) => tbl.name)
    .filter((name) => Boolean(name) && !isInternalCatalogName(name));

  const suggestedTables = realTables
    .map((name) => ({ name, score: similarityScore(tableName, name) }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .map((entry) => entry.name);

  return {
    tableName,
    rawMessage: message,
    suggestedTables,
  };
}

/**
 * Finds local-duckdb SQL table references in a TipTap document that are not
 * provided by any datasetCard, live DuckDB table, named SQL query, or Python export.
 */
export function findMissingReferencedTables(
  doc: unknown,
  knownTableNames: Iterable<string>,
): Map<string, string[]> {
  const known = new Set<string>();
  for (const name of knownTableNames) {
    if (name) known.add(name.toLowerCase());
  }

  const missing = new Map<string, string[]>();
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (node.type === 'sqlCell' || node.type === 'evidenceCell') {
      const attrs = node.attrs || {};
      const sourceKind = attrs.sourceKind || 'local-duckdb';
      if (sourceKind === 'local-duckdb' && typeof attrs.sql === 'string' && attrs.sql.trim()) {
        const blockId = String(attrs.blockId || '');
        for (const ref of extractSqlTableReferences(attrs.sql)) {
          const lower = ref.toLowerCase();
          if (known.has(lower) || isInternalCatalogName(lower)) continue;
          const existing = missing.get(ref) || [];
          if (blockId && !existing.includes(blockId)) existing.push(blockId);
          missing.set(ref, existing);
        }
      }
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(doc);
  return missing;
}

/**
 * Finds attached dataset artifacts (`artifact` nodes with CSV/TSV/Parquet/JSON/Excel files)
 * that can be promoted into DuckDB tables in one click.
 */
export function findAttachableDatasetArtifacts(doc: unknown): AttachableDatasetArtifact[] {
  const found: AttachableDatasetArtifact[] = [];
  const seen = new Set<string>();
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (node.type === 'artifact' && node.attrs) {
      const attrs = node.attrs;
      const artifactId = typeof attrs.artifactId === 'string' ? attrs.artifactId : '';
      const versionId = typeof attrs.versionId === 'string' ? attrs.versionId : '';
      const fileName = typeof attrs.filename === 'string'
        ? attrs.filename
        : typeof attrs.title === 'string'
          ? attrs.title
          : '';
      const mime = typeof attrs.mime === 'string' ? attrs.mime : '';
      if (
        artifactId &&
        versionId &&
        fileName &&
        (isDelimitedDataset(fileName) || Boolean(detectDatasetFormat(fileName, mime)))
      ) {
        const key = `${artifactId}:${versionId}`;
        if (!seen.has(key)) {
          seen.add(key);
          found.push({
            blockId: String(attrs.blockId || ''),
            artifactId,
            versionId,
            fileName,
            tableName: sanitizeTableIdentifier(fileName, 'dataset'),
            byteSize: Number(attrs.size || attrs.byteSize || 0),
          });
        }
      }
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(doc);
  return found;
}
