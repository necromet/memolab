import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import type { DatasetProfileColumn, DatasetSourceFormat } from '../../../lib/notes/wasm/sandboxProtocol';
import type { DatasetStorageSource, ExternalDatasetSource } from '../../../lib/notes/datasetStorage';
import type { DatasetReplacementRequest } from '../DatasetImportDialog';
import { DatasetCardNodeView } from './DatasetCardNodeView';

export interface DatasetCardAttributes {
  datasetId: string;
  sourceVersion?: string;
  storageSource?: DatasetStorageSource | null;
  externalSource?: ExternalDatasetSource | null;
  shareExternalSource?: boolean;
  publicDataset?: (DatasetStorageSource & { presentationId: string }) | null;
  tableName: string;
  fileName: string;
  format: DatasetSourceFormat;
  byteSize: number;
  rowCount: number;
  columnCount: number;
  profile: DatasetProfileColumn[];
  sampleRows: any[][];
  createdAt: string;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    datasetCard: {
      insertDatasetCard: (attrs: Partial<DatasetCardAttributes>) => ReturnType;
    };
  }
}

function parseJsonAttr<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export type DatasetAttachmentChoice = { file: File } | { source: DatasetStorageSource } | { sourceFileId: string };

export const DatasetCardNode = Node.create<{
  noteId: string;
  onAttachSource?: (choice: DatasetAttachmentChoice, position: number) => void;
  onReplace?: (request: DatasetReplacementRequest) => void;
}>({
  name: 'datasetCard',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addOptions() {
    return { noteId: '' };
  },

  addAttributes() {
    return {
      datasetId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-dataset-id') || '',
        renderHTML: (attrs) => (attrs.datasetId ? { 'data-dataset-id': attrs.datasetId } : {}),
      },
      sourceVersion: {
        default: null,
        parseHTML: el => el.getAttribute('data-dataset-source-version'),
        renderHTML: attrs => attrs.sourceVersion ? { 'data-dataset-source-version': attrs.sourceVersion } : {},
      },
      storageSource: { default: null, rendered: false, parseHTML: () => null },
      externalSource: { default: null, rendered: false, parseHTML: () => null },
      shareExternalSource: { default: true, rendered: false, parseHTML: () => true },
      publicDataset: { default: null, rendered: false, parseHTML: () => null },
      tableName: {
        default: 'dataset',
        parseHTML: (el) => el.getAttribute('data-table-name') || 'dataset',
        renderHTML: (attrs) => ({ 'data-table-name': attrs.tableName || 'dataset' }),
      },
      fileName: {
        default: 'dataset.csv',
        parseHTML: (el) => el.getAttribute('data-file-name') || 'dataset.csv',
        renderHTML: (attrs) => ({ 'data-file-name': attrs.fileName || 'dataset.csv' }),
      },
      format: {
        default: 'csv',
        parseHTML: (el) => (el.getAttribute('data-format') as DatasetSourceFormat) || 'csv',
        renderHTML: (attrs) => ({ 'data-format': attrs.format || 'csv' }),
      },
      byteSize: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute('data-byte-size') || 0),
        renderHTML: (attrs) => ({ 'data-byte-size': String(attrs.byteSize || 0) }),
      },
      rowCount: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute('data-row-count') || 0),
        renderHTML: (attrs) => ({ 'data-row-count': String(attrs.rowCount || 0) }),
      },
      columnCount: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute('data-column-count') || 0),
        renderHTML: (attrs) => ({ 'data-column-count': String(attrs.columnCount || 0) }),
      },
      profile: {
        default: [],
        parseHTML: (el) => parseJsonAttr(el.getAttribute('data-profile'), []),
        renderHTML: (attrs) => ({ 'data-profile': JSON.stringify(attrs.profile || []) }),
      },
      sampleRows: {
        default: [],
        parseHTML: (el) => parseJsonAttr(el.getAttribute('data-sample-rows'), []),
        renderHTML: (attrs) => ({ 'data-sample-rows': JSON.stringify(attrs.sampleRows || []) }),
      },
      createdAt: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-created-at') || '',
        renderHTML: (attrs) => (attrs.createdAt ? { 'data-created-at': attrs.createdAt } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="dataset-card"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'dataset-card' })];
  },

  addNodeView(): any {
    return ReactNodeViewRenderer(DatasetCardNodeView) as any;
  },

  addCommands() {
    return {
      insertDatasetCard:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs,
          }),
    };
  },
});

export default DatasetCardNode;
