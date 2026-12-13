import { LAB_BRAND } from '../../lib/brand';
import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { HardDrive, Download } from 'lucide-react';
import { Button } from '../ui/button';
import { MemoLogo } from '../shared/MemoLogo';
import StoragePreview from './StoragePreview';
import type { StorageFile } from '../../lib/storage/contracts';
import { formatStorageBytes } from '../../lib/storage/contracts';
import { formatDocumentTitle } from '@memolab/config';
import './storage.css';

export default function StorageSharePage() {
  const token = useLocation().pathname.split('/').at(-1) || '';
  const [files, setFiles] = useState<StorageFile[]>([]),
    [name, setName] = useState('Shared files'),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [next, setNext] = useState<number | null>(null),
    [preview, setPreview] = useState<StorageFile | null>(null);
  const load = async (offset = 0, signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(
        `/api/storage-shares/${encodeURIComponent(token)}/files?offset=${offset}`,
        { signal, credentials: 'omit', referrerPolicy: 'no-referrer' },
      );
      if (!response.ok)
        throw new Error('This share is unavailable, expired or revoked.');
      const data = await response.json();
      setFiles((old) => (offset ? [...old, ...data.files] : data.files));
      setName(data.name);
      setNext(data.nextOffset);
    } catch (e: any) {
      if (e.name !== 'AbortError') setError(e.message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };
  useEffect(() => {
    const previous = document.title;
    document.title = formatDocumentTitle([name || 'Shared files', 'Storage'], LAB_BRAND);
    return () => {
      document.title = previous;
    };
  }, [name]);

  useEffect(() => {
    const controller = new AbortController(),
      meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    void load(0, controller.signal);
    return () => {
      controller.abort();
      meta.remove();
    };
  }, [token]);
  return (
    <main className="storage-share-page min-h-screen p-5 md:p-12 bg-base-100 text-base-content">
      <div className="mx-auto max-w-4xl">
        <div className="mb-8 flex items-center gap-3">
          <HardDrive size={24} className="text-primary shrink-0" />
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-xs text-base-content/70">
              <MemoLogo height={18} decorative />
              <span aria-hidden="true">·</span>
              <span>Shared Storage</span>
            </div>
            <h1 className="text-2xl font-semibold">{name}</h1>
          </div>
        </div>
        {error ? (
          <div role="alert" className="alert alert-error alert-soft">
            <span>{error}</span>
            <Button size="sm" onClick={() => void load()}>Try again</Button>
          </div>
        ) : (
          <div className="space-y-2">
            {files.map((file) => (
              <div
                key={file.id}
                className="flex items-center gap-3 rounded-box border border-base-300 bg-base-200/40 p-4"
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left hover:text-primary transition-colors cursor-pointer"
                  onClick={() => setPreview(file)}
                >
                  {file.name}
                </button>
                <span className="text-xs font-mono text-base-content/70">
                  {formatStorageBytes(file.size)}
                </span>
                <a
                  href={`${file.contentUrl}?download=1`}
                  aria-label={`Download ${file.name}`}
                  className="btn btn-ghost btn-square btn-xs"
                >
                  <Download size={16} />
                </a>
              </div>
            ))}
            {loading && <p role="status">Loading shared files…</p>}
            {!loading && !files.length && <p>No active files in this share.</p>}
            {next !== null && (
              <Button disabled={loading} onClick={() => void load(next)}>
                Load more
              </Button>
            )}
          </div>
        )}
        <StoragePreview file={preview} onClose={() => setPreview(null)} />
      </div>
    </main>
  );
}
