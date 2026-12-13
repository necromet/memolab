import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { downloadBlob, NoteDataTable } from '../note-bi.jsx';
import ArtifactDialog from './dialog.jsx';

export default function DatasetSourceDialog({ source, columns, rows, onClose }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function download() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const response = await fetch(source.url);
      if (!response.ok) throw new Error('Source unavailable');
      downloadBlob(await response.blob(), source.filename);
    } catch {
      setError('Couldn’t download the source CSV. Try again.');
    } finally {
      setPending(false);
    }
  }

  return <ArtifactDialog title={source.filename} onClose={onClose} actions={
    <button type="button" aria-disabled={pending} onClick={download}>
      <Download size={14} aria-hidden="true" />Download source CSV
    </button>
  }>
    {pending && <p className="artifact-status" role="status">Preparing CSV…</p>}
    {error && <p className="artifact-status" role="alert">{error}</p>}
    {columns.length > 0 && rows.length > 0 && <div className="artifact-frame artifact-csv-sample">
      <NoteDataTable caption="CSV sample" columns={columns} rows={rows} showSearch={false} pageSize={10} />
    </div>}
  </ArtifactDialog>;
}
