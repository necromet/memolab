import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { PythonExecutionNodeView } from './PythonExecutionNodeView';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    pythonCell: {
      insertPythonCell: (attrs?: { code?: string }) => ReturnType;
    };
  }
}

export interface PythonCellAttributes {
  code: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  executionTime: number | null;
  executionCount?: number | null;
  packages?: string[];
  tableOutput?: { columns: string[]; rows: any[][]; rowCount: number } | null;
  exportedTables?: string[];
  title?: string;
  isCodeCollapsed?: boolean;
  images: string[];
}

export const PythonExecutionNode = Node.create({
  name: 'pythonCell',

  group: 'block',

  atom: true,

  draggable: true,

  selectable: true,

  addOptions() { return { noteId: '' }; },

  addAttributes() {
    const noteId = this.options.noteId;
    return {
      title: {
        default: '',
        parseHTML: element => element.getAttribute('data-cell-title') || '',
        renderHTML: attrs => attrs.title ? { 'data-cell-title': attrs.title } : {},
      },
      run: {
        default: null,
        parseHTML: element => {
          try { return JSON.parse(element.getAttribute('data-cell-run') || 'null'); }
          catch { return null; }
        },
        renderHTML: attrs => attrs.run ? { 'data-cell-run': JSON.stringify(attrs.run) } : {},
      },
      code: {
        default: '# Python 3 Code Cell\nimport math\n\nprint("Hello from Memo!")\nprint(f"pi = {math.pi:.4f}")',
        parseHTML: (element) => element.getAttribute('data-code') || '',
        renderHTML: (attributes) => ({
          'data-code': attributes.code,
        }),
      },
      stdout: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-stdout') || '',
        renderHTML: (attributes) => ({
          'data-stdout': attributes.stdout,
        }),
      },
      stderr: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-stderr') || '',
        renderHTML: (attributes) => ({
          'data-stderr': attributes.stderr,
        }),
      },
      exitCode: {
        default: null,
        parseHTML: (element) => {
          const val = element.getAttribute('data-exit-code');
          return val !== null && val !== '' ? Number(val) : null;
        },
        renderHTML: (attributes) => ({
          'data-exit-code': attributes.exitCode !== null ? String(attributes.exitCode) : undefined,
        }),
      },
      executionTime: {
        default: null,
        parseHTML: (element) => {
          const val = element.getAttribute('data-execution-time');
          return val !== null && val !== '' ? Number(val) : null;
        },
        renderHTML: (attributes) => ({
          'data-execution-time': attributes.executionTime !== null ? String(attributes.executionTime) : undefined,
        }),
      },
      images: {
        default: [],
        parseHTML: (element) => {
          try {
            return JSON.parse(element.getAttribute('data-images') || '[]');
          } catch {
            return [];
          }
        },
        renderHTML: (attributes) => ({
          'data-images': JSON.stringify(attributes.images || []),
        }),
      },
      savedArtifacts: {
        default: [],
        parseHTML: element => { if (element.getAttribute('data-note-owner') !== noteId) return []; try { return JSON.parse(element.getAttribute('data-saved-artifacts') || '[]'); } catch { return []; } },
        renderHTML: attrs => ({ 'data-saved-artifacts': JSON.stringify(attrs.savedArtifacts || []) }),
      },
      artifactWarning: {
        default: '',
        parseHTML: element => element.getAttribute('data-artifact-warning') || '',
        renderHTML: attrs => ({ 'data-artifact-warning': attrs.artifactWarning }),
      },
      executionCount: {
        default: null,
        parseHTML: element => {
          const val = element.getAttribute('data-execution-count');
          return val !== null && val !== '' ? Number(val) : null;
        },
        renderHTML: attrs => (attrs.executionCount != null ? { 'data-execution-count': String(attrs.executionCount) } : {}),
      },
      packages: {
        default: [],
        parseHTML: element => {
          try { return JSON.parse(element.getAttribute('data-packages') || '[]'); }
          catch { return []; }
        },
        renderHTML: attrs => (Array.isArray(attrs.packages) && attrs.packages.length ? { 'data-packages': JSON.stringify(attrs.packages) } : {}),
      },
      tableOutput: {
        default: null,
        parseHTML: element => {
          try { return JSON.parse(element.getAttribute('data-table-output') || 'null'); }
          catch { return null; }
        },
        renderHTML: attrs => (attrs.tableOutput ? { 'data-table-output': JSON.stringify(attrs.tableOutput) } : {}),
      },
      exportedTables: {
        default: [],
        parseHTML: element => {
          try { return JSON.parse(element.getAttribute('data-exported-tables') || '[]'); }
          catch { return []; }
        },
        renderHTML: attrs => (Array.isArray(attrs.exportedTables) && attrs.exportedTables.length ? { 'data-exported-tables': JSON.stringify(attrs.exportedTables) } : {}),
      },
      isCodeCollapsed: {
        default: false,
        parseHTML: element => element.getAttribute('data-code-collapsed') === 'true',
        renderHTML: attrs => (attrs.isCodeCollapsed ? { 'data-code-collapsed': 'true' } : {}),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'div[data-type="python-cell"]' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'python-cell', 'data-note-owner': this.options.noteId })];
  },

  addNodeView(): any {
    return ReactNodeViewRenderer(PythonExecutionNodeView) as any;
  },

  addCommands() {
    return {
      insertPythonCell:
        (attrs?: { code?: string }) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: attrs || {},
          });
        },
    };
  },
});

export default PythonExecutionNode;
