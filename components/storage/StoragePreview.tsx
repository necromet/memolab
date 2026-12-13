import { ArtifactFrame, ArtifactPreview, CodePreview, MediaPreview, SpreadsheetPreview } from '@memolab/ui/artifacts';
import React, { useEffect, useState } from 'react';
import DOMPurify from 'dompurify';
import { Download, File } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '../ui/dialog';
import { Button } from '../ui/button';
import type { StorageFile } from '../../lib/storage/contracts';

function DocumentPreview({ file }: { file: StorageFile }) {
  const [result, setResult] = useState<any>(null),
    [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let worker: Worker | undefined;
    setResult(null);
    setError('');
    const ext = file.name.split('.').at(-1)?.toLowerCase() || '';
    if (file.size > 10 * 1024 ** 2) {
      setError(
        'This file exceeds the 10 MiB preview limit. Download it to view.',
      );
      return;
    }
    const timer = setTimeout(() => {
      controller.abort();
      worker?.terminate();
      setError('Preview exceeded its time budget. Download the file to view.');
    }, 10000);
    void fetch(file.contentUrl, {
      signal: controller.signal,
      credentials: 'include',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not read this file');
        if (['csv', 'tsv', 'xlsx', 'docx', 'zip', 'ipynb'].includes(ext)) {
          const bytes = await response.arrayBuffer();
          if (controller.signal.aborted) return;
          worker = new Worker(new URL('./preview.worker.ts', import.meta.url), {
            type: 'module',
          });
          worker.onmessage = (e) => {
            clearTimeout(timer);
            if (e.data.error) setError(e.data.error);
            else setResult(e.data);
            worker?.terminate();
          };
          worker.onerror = () => {
            clearTimeout(timer);
            setError('This document could not be previewed.');
            worker?.terminate();
          };
          worker.postMessage({ bytes, extension: ext }, [bytes]);
        } else {
          const text = await response.text();
          if (!controller.signal.aborted) {
            setResult({ kind: 'text', text: text.slice(0, 2000000) });
            clearTimeout(timer);
          }
        }
      })
      .catch((e) => {
        if (e.name !== 'AbortError') setError(e.message);
      });
    return () => {
      clearTimeout(timer);
      controller.abort();
      worker?.terminate();
    };
  }, [file.id, file.contentUrl]);
  if (error)
    return (
      <div
        role="status"
        className="p-8 text-center text-sm text-[var(--text-400)]"
      >
        {error}
      </div>
    );
  if (!result)
    return (
      <p role="status" className="p-8 text-sm">
        Loading preview…
      </p>
    );
  if (result.kind === 'text') return <CodePreview text={result.text} language={file.name.split('.').at(-1)} />;
  if (result.kind === 'html')
    return (
      <article
        className="storage-document-preview p-5"
        dangerouslySetInnerHTML={{
          __html: DOMPurify.sanitize(result.html, {
            USE_PROFILES: { html: true },
            FORBID_TAGS: ['style', 'iframe', 'form', 'video', 'audio'],
            FORBID_ATTR: ['style', 'srcset'],
            ALLOW_DATA_ATTR: false,
          }),
        }}
      />
    );
  if (result.kind === 'table') return <SpreadsheetPreview sheets={result.sheets} />;
  return <ArtifactFrame><ArtifactPreview data={result} /></ArtifactFrame>;
}
function ImagePreview({ file }: { file: StorageFile }) {
  const [attempt, setAttempt] = useState(0),
    [loading, setLoading] = useState(true),
    [failed, setFailed] = useState(false);
  return (
    <div className="min-h-32">
      {loading && <p role="status" className="p-8 text-center text-sm text-[var(--text-400)]">Loading image…</p>}
      {failed ? (
        <div role="status" className="flex flex-col items-center gap-3 p-8 text-center text-sm text-[var(--text-400)]">
          <p>Could not load this image. Try again or download the original.</p>
          <Button variant="outline" size="sm" onClick={() => {
            setLoading(true);
            setFailed(false);
            setAttempt(previous => previous + 1);
          }}>Retry preview</Button>
        </div>
      ) : (
        <img
          key={attempt}
          src={file.contentUrl}
          alt={file.name}
          onLoad={() => setLoading(false)}
          onError={() => { setLoading(false); setFailed(true); }}
          className={`mx-auto max-h-[65vh] max-w-full object-contain${loading ? ' hidden' : ''}`}
        />
      )}
    </div>
  );
}

export function StoragePreviewBody({ file }: { file: StorageFile }) {
  const ext = file.name.split('.').at(-1)?.toLowerCase() || '';
  if (file.mime.startsWith('image/') && file.mime !== 'image/svg+xml')
    return <ImagePreview key={`${file.id}:${file.contentUrl}`} file={file} />;
  if (/^(video|audio)\//.test(file.mime) || file.mime === 'application/pdf') {
    return <ArtifactFrame><MediaPreview data={{ mime: file.mime, src: file.contentUrl, title: file.name, downloadUrl: file.contentUrl + '?download=1' }} credentials="include" /></ArtifactFrame>;
  }
  if (
    file.mime.startsWith('text/') ||
    ['json', 'xml', 'svg', 'csv', 'tsv', 'xlsx', 'docx', 'zip', 'ipynb'].includes(ext)
  )
    return <DocumentPreview file={file} />;
  return (
    <div className="flex flex-col items-center gap-4 p-12 text-center text-[var(--text-400)]">
      <File size={40} />
      <p>
        Preview is unavailable for this format. Download the file to view it.
      </p>
    </div>
  );
}
export default function StoragePreview({
  file,
  onClose,
}: {
  file: StorageFile | null;
  onClose: () => void;
}) {
  const [uses, setUses] = useState<any[]>([]);
  useEffect(() => {
    setUses([]);
    if (!file?.contentUrl.startsWith('/api/storage/files/')) return;
    const controller = new AbortController();
    void fetch(`/api/storage/files/${file.id}/usage`, { credentials: 'include', signal: controller.signal })
      .then(async response => { if (response.ok) setUses((await response.json()).independentRagCopies || []); }).catch(() => {});
    return () => controller.abort();
  }, [file?.id]);
  return (
    <Dialog
      open={!!file}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="storage-preview-dialog max-w-5xl">
        <DialogHeader>
          <DialogTitle>{file?.name}</DialogTitle>
          <DialogDescription>File preview</DialogDescription>
        </DialogHeader>
        {file && (
          <>
            <div className="min-h-32 overflow-auto">
              <StoragePreviewBody key={file.id} file={file} />
            </div>
            <a
              href={`${file.contentUrl}?download=1`}
              className="inline-flex items-center gap-2 text-sm"
            >
              <Download size={16} />
              Download original
            </a>
            {!!uses.length && <div className="text-xs space-y-1"><p>Independent RAG copies retain their own quota and lifecycle. Deleting this source does not delete them.</p>{uses.map(use => <a key={use.version_id} className="block underline break-all" href={`/rag?view=documents&collection=${encodeURIComponent(use.collection_id)}&document=${encodeURIComponent(use.document_id)}&version=${encodeURIComponent(use.version_id)}`}>RAG document {use.document_id} · imported {new Date(use.imported_at).toLocaleString()}</a>)}</div>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
