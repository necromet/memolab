import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { HardDrive, Search, X } from 'lucide-react';
import { authSession } from '../../lib/auth/authSession';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { MathCurveLoader } from '../ui/math-curve-loader';
import {
  DatasetAlertBanner,
  DatasetTransferProgress,
  getFileFormatBadge,
} from '../shared/DatasetModalPrimitives';
import { storageFiles } from '../../services/storageService';
import {
  formatStorageBytes,
  type StorageFile,
} from '../../lib/storage/contracts';

export default function StorageFilePicker({
  open,
  onClose,
  onSelect,
  accept,
  filter,
  disabledReason,
  description = 'The selected file is copied into the destination feature using its format and size limits.',
  selectionLabel = 'Copying original…',
  title = 'Choose a Storage file',
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (file: StorageFile) => Promise<void> | void;
  accept?: (file: StorageFile) => boolean;
  filter?: (file: StorageFile) => boolean;
  disabledReason?: (file: StorageFile) => string | undefined;
  description?: string;
  selectionLabel?: string;
  title?: string;
}) {
  const [files, setFiles] = useState<StorageFile[]>([]),
    [search, setSearch] = useState(''),
    [next, setNext] = useState<number | null>(null),
    [error, setError] = useState(''),
    [locked, setLocked] = useState(false),
    [busy, setBusy] = useState(false),
    [selecting, setSelecting] = useState(false),
    generation = useRef(0);
  const visibleFiles = filter ? files.filter(filter) : files;
  const load = async (offset = 0) => {
    const sequence = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const session = await authSession.refresh();
      if (!session.authenticated) {
        setLocked(true);
        return;
      }
      setLocked(false);
      const data = await storageFiles({ all: '1', search, offset });
      if (sequence === generation.current) {
        setFiles((old) => (offset ? [...old, ...data.files] : data.files));
        setNext(data.nextOffset);
      }
    } catch (e: any) {
      if (sequence === generation.current) setError(e.message);
    } finally {
      if (sequence === generation.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => void load(), 150);
    return () => {
      generation.current++;
      clearTimeout(timer);
    };
  }, [open, search]);

  const hasSearch = search.trim().length > 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value && !selecting) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg max-h-[85dvh] flex flex-col gap-0 p-0 overflow-hidden bg-base-100 text-base-content">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-base-300 text-left">
          <DialogTitle className="flex items-center gap-2 text-base">
            <HardDrive size={18} className="shrink-0 text-primary" aria-hidden="true" />
            <span>{title}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-base-content/70 leading-relaxed">
            {description}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 flex flex-col gap-3 px-6 py-4 overflow-hidden">
          {locked ? (
            <DatasetAlertBanner tone="info" title="Sign in required">
              <Link className="underline font-medium hover:opacity-80" to="/login">
                Sign in
              </Link>{' '}
              to access workspace storage files.
            </DatasetAlertBanner>
          ) : (
            <>
              <div className="relative shrink-0">
                <Search
                  size={14}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base-content/65"
                />
                <Input
                  aria-label="Search stored files"
                  placeholder="Search files by name…"
                  value={search}
                  disabled={selecting}
                  onChange={(e) => setSearch(e.target.value)}
                  className="input-sm pl-8 pr-8 text-xs"
                />
                {hasSearch && !selecting && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearch('')}
                    className="ui-icon-button btn btn-ghost btn-square btn-xs absolute right-1.5 top-1/2 -translate-y-1/2 text-base-content/70"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </div>

              {error && (
                <DatasetAlertBanner tone="danger">
                  {error}
                </DatasetAlertBanner>
              )}

              {selecting && (
                <DatasetTransferProgress stageLabel={selectionLabel} />
              )}

              <div
                aria-busy={busy || selecting}
                className="flex-1 min-h-0 max-h-80 overflow-y-auto rounded-box border border-base-300 bg-base-200/40 p-1.5 space-y-1"
              >
                {busy && visibleFiles.length === 0 ? (
                  <div className="space-y-1.5 p-1">
                    <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-base-content/70">
                      <MathCurveLoader size={15} />
                      <span role="status">Loading…</span>
                    </div>
                    {[0, 1, 2].map((idx) => (
                      <div key={idx} className="skeleton h-10 w-full rounded-field" />
                    ))}
                  </div>
                ) : (
                  <>
                    {visibleFiles.map((file) => {
                      const reason =
                        disabledReason?.(file) ||
                        (accept && !accept(file) ? 'This file is incompatible with the destination format or size limit.' : undefined);
                      const fmt = getFileFormatBadge(file.name);
                      return (
                        <div key={file.id} className="rounded-field transition-colors">
                          <Button
                            key={file.id}
                            variant="ghost"
                            className="flex h-auto w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
                            disabled={busy || selecting || !!reason}
                            onClick={() => {
                              setSelecting(true);
                              void Promise.resolve(onSelect(file))
                                .then(onClose)
                                .catch((e) => setError(e.message))
                                .finally(() => setSelecting(false));
                            }}
                          >
                            <span className="min-w-0 flex-1 truncate text-xs font-medium text-base-content">
                              {file.name}
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              {fmt && (
                                <span className="badge badge-outline badge-xs border-base-300 bg-base-100 font-mono text-[10px] text-base-content/75">
                                  {fmt}
                                </span>
                              )}
                              <span className="font-mono text-xs tabular-nums text-base-content/70">
                                {formatStorageBytes(file.size)}
                              </span>
                            </span>
                          </Button>
                          {reason && (
                            <p className="px-3 pb-2 text-xs text-base-content/70 leading-snug">
                              {reason}
                            </p>
                          )}
                        </div>
                      );
                    })}

                    {!visibleFiles.length && !busy && (
                      <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
                        <p className="text-xs font-medium text-base-content/85">
                          {hasSearch ? `No files match “${search.trim()}”.` : 'No files found.'}
                        </p>
                        <p className="text-xs text-base-content/70">
                          {hasSearch
                            ? 'Try a different filename or clear the search filter.'
                            : 'Upload compatible files in Storage to reuse them here.'}
                        </p>
                        {hasSearch ? (
                          <Button type="button" size="xs" variant="outline" onClick={() => setSearch('')}>
                            Clear search
                          </Button>
                        ) : (
                          <Button asChild size="xs" variant="outline">
                            <Link to="/storage">Open Storage</Link>
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {busy && visibleFiles.length > 0 && !selecting && (
                <div className="flex items-center gap-2 text-xs text-base-content/70">
                  <MathCurveLoader size={14} />
                  <span role="status">Loading…</span>
                </div>
              )}

              {next !== null && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || selecting}
                  onClick={() => void load(next)}
                  className="w-full"
                >
                  Load more
                </Button>
              )}
            </>
          )}
        </div>

        <DialogFooter className="flex items-center justify-between sm:justify-between gap-2 px-6 py-3.5 border-t border-base-300 bg-base-100">
          <span className="text-xs text-base-content/70 font-mono tabular-nums">
            {!locked && visibleFiles.length > 0 ? `${visibleFiles.length} ${visibleFiles.length === 1 ? 'file' : 'files'}` : ''}
          </span>
          <Button type="button" variant="ghost" disabled={selecting} onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
