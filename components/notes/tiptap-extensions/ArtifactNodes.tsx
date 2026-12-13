import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Button } from '@/components/ui/button';
import { artifactReferenceDefaults, dashboardDefaults } from '../../../lib/native-agent/noteArtifactNodes';
import { NoteArtifactReader } from '../NoteArtifactReader';
import { DashboardBlock } from '../NoteDashboardDialog';

export type InsertKind = 'artifact' | 'dataset' | 'notebook' | 'result' | 'dashboard' | 'template';

function ArtifactView({ node, getPos, extension }: NodeViewProps) {
  const noteId = extension.options.noteId;
  const isDashboard = node.type.name === 'dashboardEmbed';
  function open(edit: boolean) {
    const position = getPos();
    if (typeof position !== 'number') return;
    extension.options.open({ position, edit, attrs: node.attrs,
      kind: isDashboard ? 'dashboard' : node.type.name === 'importedResult' ? 'result' : 'artifact' });
  }
  return <NodeViewWrapper contentEditable={false} data-note-cell-id={node.attrs.blockId} className="notes-artifact-node">
    {isDashboard ? <DashboardBlock noteId={noteId} attrs={node.attrs} /> : <NoteArtifactReader noteId={noteId} attrs={node.attrs} showOriginalDownload />}
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="ghost" className={isDashboard ? 'min-h-11 h-auto whitespace-normal' : undefined} onClick={() => open(true)}>{isDashboard ? 'Edit dashboard' : 'Presentation settings'}</Button>
      {!isDashboard && <Button type="button" size="sm" variant="ghost" onClick={() => open(false)}>Replace results</Button>}
    </div>
  </NodeViewWrapper>;
}

function artifactNode(name: string, defaults: Record<string, unknown>) {
  return Node.create({
    name, group: 'block', atom: true, draggable: true,
    addOptions: () => ({ noteId: '', open: (_value: any) => {} }),
    addAttributes: () => Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, {
      default: value,
      parseHTML: (element: HTMLElement) => {
        try { return JSON.parse(element.getAttribute(`data-artifact-${key.toLowerCase()}`) ?? 'null') ?? value; }
        catch { return value; }
      },
      renderHTML: (attrs: any) => ({ [`data-artifact-${key.toLowerCase()}`]: JSON.stringify(attrs[key]) }),
    }])),
    parseHTML() {
      return [{ tag: `div[data-note-artifact="${name}"]`, getAttrs: (element: HTMLElement) =>
        element.getAttribute('data-note-owner') === this.options.noteId ? null : false }];
    },
    renderHTML({ HTMLAttributes }) {
      return ['div', mergeAttributes(HTMLAttributes, { 'data-note-artifact': name, 'data-note-owner': this.options.noteId }),
        name === 'dashboardEmbed' ? 'Live dashboard' : 'Saved artifact'];
    },
    addNodeView: () => ReactNodeViewRenderer(ArtifactView),
  });
}
export const ArtifactNode = artifactNode('artifact', artifactReferenceDefaults);
export const ImportedResultNode = artifactNode('importedResult', artifactReferenceDefaults);
export const DashboardEmbedNode = artifactNode('dashboardEmbed', dashboardDefaults);
