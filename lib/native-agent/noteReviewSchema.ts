import { NoteDocumentNode, NoteTabsNode, NoteTabPanelNode } from '../../components/notes/tiptap-extensions/NoteTabsSchema';
import { NoteLayoutNode, NoteLayoutSlotNode } from '../../components/notes/tiptap-extensions/NoteLayoutSchema';
import { DEFAULT_CALLOUT_ICON } from '@memolab/ui/note-icons';
import { artifactReferenceDefaults, dashboardDefaults } from './noteArtifactNodes';
import { getSchema, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Highlight from '@tiptap/extension-highlight';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle, FontFamily, FontSize } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table-row';
import { TableHeader } from '@tiptap/extension-table-header';
import { TableCell } from '@tiptap/extension-table-cell';
import { NativeBlockIdentity } from '../../components/notes/extensions/NativeBlockIdentity';
import { NoteLink } from '../../components/notes/tiptap-extensions/NoteLink';

// Schema only: executable cells and React node views are deliberately absent.
const passive = (name: string, defaults: Record<string, unknown>, content?: string) => Node.create({
  name, group: 'block', ...(content ? { content, defining: true } : { atom: true }), ...(name === 'codeBlock' ? { code: true, marks: '' } : {}),
  addAttributes: () => Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, { default: value }])),
});

export const noteReviewSchema = getSchema([
  NativeBlockIdentity, NoteDocumentNode, NoteTabsNode, NoteTabPanelNode, NoteLayoutNode, NoteLayoutSlotNode,
  StarterKit.configure({ document: false, codeBlock: false, link: false, underline: false, heading: { levels: [1, 2, 3] } }),
  TaskList, TaskItem.configure({ nested: true }), Highlight.configure({ multicolor: false }),
  Link.configure({ openOnClick: false, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } }), NoteLink, Image.extend({ addAttributes() { return { ...this.parent?.(), caption: { default: '' }, width: { default: null }, height: { default: null } }; } }).configure({ allowBase64: true }), Underline,
  TextAlign.configure({ types: ['heading', 'paragraph'] }), TextStyle, FontFamily, FontSize, Color,
  passive('video', { src: '', poster: '', caption: '' }),
  passive('codeBlock', { language: null }, 'text*'),
  Table, TableRow, TableHeader, TableCell,
  passive('callout', { icon: DEFAULT_CALLOUT_ICON, emoji: DEFAULT_CALLOUT_ICON }, 'block+'),
  passive('toggle', { open: true }, 'block+'),
  passive('artifact', artifactReferenceDefaults),
  passive('importedResult', artifactReferenceDefaults),
  passive('dashboardEmbed', dashboardDefaults),
  passive('datasetCard', {
    datasetId: '', sourceVersion: null, storageSource: null, publicDataset: null, tableName: 'dataset', fileName: 'dataset.csv', format: 'csv',
    byteSize: 0, rowCount: 0, columnCount: 0, profile: [], sampleRows: [], createdAt: '',
  }),
  passive('pythonCell', {
    title: '', run: null, code: '', stdout: '', stderr: '', exitCode: null, executionTime: null,
    images: [], savedArtifacts: [], artifactWarning: '',
    executionCount: null, packages: [], tableOutput: null, exportedTables: [], isCodeCollapsed: false,
  }),
  // Keep the editor's attribute order so an accepted candidate retains its version after parsing.
  passive('sqlCell', {
    run: null, sourceKind: 'local-duckdb', autoRun: false, resultSchema: null,
    queryName: null, sourceQueryName: null, projectId: null, projectName: null, viewId: null, viewName: null,
    viewRevision: null, refreshedAt: null, refreshError: null,
    sql: '', connectionId: 'local-duckdb', connectionName: 'DuckDB (Local WASM)',
    chartType: 'bar', xAxis: '', yAxes: [], chartTitle: '', chartConfig: null, kpiConfig: null, columnFormats: null, showSearch: true, filterColumns: [],
    columns: [], rows: [], rowCount: 0, executionTime: null, isSqlCollapsed: false, viewMode: 'table',
    layoutWidth: 'full', hideOnPublish: false,
  }),
  passive('noteFilter', {
    filterName: 'filter_1', label: 'Filter', controlType: 'dropdown',
    sourceQueryName: '', column: '', multiSelect: false, defaultValue: null, cachedOptions: [], urlSync: true,
    layoutWidth: 'full',
  }),
// Some workspace extensions resolve a different installed peer copy of core.
// getSchema consumes their compatible configuration, not an editor instance.
] as unknown as Parameters<typeof getSchema>[0]);
