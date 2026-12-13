import { useMemo } from 'react';
import { ArtifactCard, createArtifactSource } from '@memolab/ui/artifacts';

export function noteArtifactUrl(noteId: string, presentationId: string) {
  return `/api/notes/${encodeURIComponent(noteId)}/artifacts/presentations/${encodeURIComponent(presentationId)}`;
}

export type ArtifactDownload = 'none' | 'original' | 'selected';

export function NoteArtifactReader({ noteId, attrs, onDownloadChange, disabled, showOriginalDownload }: {
  noteId: string; attrs: any; onDownloadChange?: (option: ArtifactDownload) => void; disabled?: boolean; showOriginalDownload?: boolean;
}) {
  const url = typeof attrs.presentationId === 'string' ? noteArtifactUrl(noteId, attrs.presentationId) : null;
  const source = useMemo(() => createArtifactSource(url, { credentials: 'same-origin' }), [url]);
  return <ArtifactCard source={source} layout={attrs.layout} showOriginalDownload={showOriginalDownload} renderSettings={onDownloadChange && (data => <div className="grid gap-1 mt-2 text-sm">
    <label className="flex flex-wrap items-center gap-2">Reader downloads
      <select className="rounded-lg border p-1" disabled={disabled} value={data.downloadKind || 'none'} onChange={event => onDownloadChange(event.target.value as ArtifactDownload)}>
        <option value="none">None</option>
        {data.selectedDownloadAvailable && <option value="selected">Generated notebook with selection</option>}
        <option value="original">Complete original file</option>
      </select>
    </label>
    <p>{data.downloadKind === 'original' ? 'Readers can download the complete file, including all rows and columns in a dataset.' : data.downloadKind === 'selected' ? 'Readers can download the selected notebook content.' : 'The original download is disabled.'}</p>
  </div>)} />;
}
