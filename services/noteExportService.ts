import { persistPythonArtifacts, type PythonArtifacts } from './notePythonArtifacts';
import * as db from './apiDatabaseAdapter';

export interface DatabaseExportOptions {
  sql: string;
  columns: string[];
  rows: any[][];
  executionTime: number;
  rowCount: number;
  chartImage?: string;
  title?: string;
  connectionId?: string;
  connectionName?: string;
  chartType?: 'bar' | 'line' | 'area' | 'pie' | 'table';
  xAxis?: string;
  yAxes?: string[];
  asSqlCell?: boolean;
}

export interface SqlCellExportOptions {
  sql: string;
  connectionId?: string;
  connectionName?: string;
  columns?: string[];
  rows?: any[][];
  rowCount?: number;
  executionTime?: number | null;
  chartType?: 'bar' | 'line' | 'area' | 'pie' | 'table';
  xAxis?: string;
  yAxes?: string[];
  chartTitle?: string;
  title?: string;
}

export type EvidenceExportOptions = SqlCellExportOptions;

/**
 * Constructs a live SQL & Chart Tiptap cell
 */
export function buildSqlCellBlock(options: SqlCellExportOptions) {
  const content: any[] = [];

  if (options.title) {
    content.push({
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: options.title }],
    });
  }

  content.push({
    type: 'evidenceCell',
    attrs: {
      sql: options.sql.trim(),
      connectionId: options.connectionId || '',
      connectionName: options.connectionName || '',
      chartType: options.chartType || 'bar',
      xAxis: options.xAxis || '',
      yAxes: options.yAxes || [],
      chartTitle: options.chartTitle || '',
      columns: options.columns || [],
      rows: options.rows || [],
      rowCount: options.rowCount || (options.rows ? options.rows.length : 0),
      executionTime: options.executionTime ?? null,
      isSqlCollapsed: false,
      viewMode: options.chartType && options.chartType !== 'table' ? 'chart' : 'table',
    },
  });

  return content;
}

export const buildEvidenceCellBlock = buildSqlCellBlock;

export interface PythonExportOptions {
  code: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  executionTime: number | null;
  images?: string[];
  title?: string;
}

/**
 * Constructs Tiptap document blocks for a database query result
 */
export function buildDatabaseQueryBlocks(options: DatabaseExportOptions) {
  const content: any[] = [];

  // 1. Heading
  content.push({
    type: 'heading',
    attrs: { level: 2 },
    content: [{ type: 'text', text: options.title || 'SQL Query Results' }],
  });

  // 2. SQL Code block
  if (options.sql.trim()) {
    content.push({
      type: 'codeBlock',
      attrs: { language: 'sql' },
      content: [{ type: 'text', text: options.sql.trim() }],
    });
  }

  // 3. Execution metadata callout
  content.push({
    type: 'callout',
    attrs: { icon: 'Database' },
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: `Executed in ${options.executionTime}ms • ${options.rowCount} row${options.rowCount !== 1 ? 's' : ''} returned at ${new Date().toLocaleTimeString()}`,
          },
        ],
      },
    ],
  });

  // 4. Chart Image (if visualizer captured a snapshot)
  if (options.chartImage) {
    content.push({
      type: 'image',
      attrs: {
        src: options.chartImage,
        alt: 'Query Chart Visualization',
      },
    });
  }

  // 5. Native Table block (cap at 50 rows for editor responsiveness)
  if (options.columns.length > 0 && options.rows.length > 0) {
    const maxRows = Math.min(options.rows.length, 50);
    const tableRows: any[] = [];

    // Header row
    tableRows.push({
      type: 'tableRow',
      content: options.columns.map((col) => ({
        type: 'tableHeader',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: col }] }],
      })),
    });

    // Data rows
    for (let r = 0; r < maxRows; r++) {
      const row = options.rows[r];
      tableRows.push({
        type: 'tableRow',
        content: options.columns.map((_, cIdx) => {
          const val = row[cIdx];
          const text = val === null || val === undefined ? 'NULL' : typeof val === 'object' ? JSON.stringify(val) : String(val);
          return {
            type: 'tableCell',
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          };
        }),
      });
    }

    content.push({
      type: 'table',
      content: tableRows,
    });

    if (options.rows.length > 50) {
      content.push({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: `(Showing first 50 of ${options.rows.length} rows)`,
          },
        ],
      });
    }
  }

  return content;
}

/**
 * Constructs Tiptap document blocks for a Python script run
 */
export function buildPythonScriptBlocks(options: PythonExportOptions) {
  const content: any[] = [];

  content.push({
    type: 'heading',
    attrs: { level: 2 },
    content: [{ type: 'text', text: options.title || 'Python Execution' }],
  });

  content.push({
    type: 'pythonCell',
    attrs: {
      code: options.code,
      stdout: options.stdout || '',
      stderr: options.stderr || '',
      exitCode: options.exitCode,
      executionTime: options.executionTime,
      images: options.images || [],
    },
  });

  return content;
}

/**
 * Exports blocks to either a new note or an existing note
 */
export async function exportToNote(params: {
  title: string;
  icon?: string;
  blocks: any[];
  targetNoteId?: string | null;
  pythonArtifacts?: PythonArtifacts;
}): Promise<{ id: string; title: string }> {
  const { title, icon, blocks, targetNoteId, pythonArtifacts } = params;
  const attach = async (noteId: string) => {
    if (!pythonArtifacts) return blocks;
    const { refs, omitted } = await persistPythonArtifacts(noteId, pythonArtifacts);
    return blocks.map(block => block.type === 'pythonCell' ? { ...block, attrs: { ...block.attrs, savedArtifacts: refs, artifactWarning: omitted ? `${omitted} generated files could not be captured or saved.` : '' } } : block);
  };

  if (targetNoteId) {
    const existing = await db.getNote(targetNoteId);
    const existingBlocks = existing.blocks;
    const existingContent = Array.isArray(existingBlocks) ? existingBlocks
      : Array.isArray(existingBlocks?.content) ? existingBlocks.content : [];
    const mergedContent = [...existingContent, ...await attach(targetNoteId)];
    const updated = await db.saveNote(targetNoteId, {
      expectedUpdatedAt: existing.updatedAt,
      blocks: {
        type: 'doc',
        content: mergedContent,
      } as any,
    });

    return { id: updated.id, title: updated.title };
  } else {
    const fullDoc = {
      type: 'doc',
      content: blocks,
    };

    const created = await db.createNote(title || 'Untitled', icon || 'FileText', null, fullDoc as any);
    if (pythonArtifacts) {
      const attached = await attach(created.id);
      await db.saveNote(created.id, { expectedUpdatedAt: created.updatedAt, blocks: { ...fullDoc, content: attached } as any });
    }
    return { id: created.id, title: created.title };
  }
}
