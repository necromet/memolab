import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import * as api from '../../services/storageService';
import { formatStorageBytes } from '../../lib/storage/contracts';
import { Button } from '../ui/button';
import {
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  RotateCw,
  X,
  UploadCloud,
  CheckCircle2,
  LoaderCircle,
  CircleAlert,
} from 'lucide-react';

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  type: string;
  lastModified: number;
  folderId: string | null;
  state:
    | 'queued'
    | 'uploading'
    | 'processing'
    | 'paused'
    | 'reselect'
    | 'failed'
    | 'ready'
    | 'cancelled';
  progress: number;
  serverState?: string;
  uploadId?: string;
  error?: string;
  file?: File;
}
interface UploadContext {
  items: UploadItem[];
  enqueue: (files: File[], folderId: string | null) => Promise<void>;
  pause: (id: string) => void;
  retry: (id: string, file?: File) => void;
  cancel: (id: string) => void;
  setAuthorized: (value: boolean) => void;
  clear: () => void;
}
const Context = createContext<UploadContext | null>(null);
const queueKey = 'memolab_storage_uploads';
function persist(items: UploadItem[]) {
  try {
    localStorage.setItem(
      queueKey,
      JSON.stringify(
        items
          .filter((i) => !['ready', 'cancelled'].includes(i.state))
          .map(({ file, ...item }) => item),
      ),
    );
  } catch {}
}
export function StorageUploadsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [items, setItems] = useState<UploadItem[]>([]),
    [authorized, setAuthorized] = useState<boolean | null>(null);
  const itemsRef = useRef(items),
    authorizedRef = useRef(authorized),
    active = useRef(new Map<string, AbortController>()),
    generation = useRef(0);
  itemsRef.current = items;
  authorizedRef.current = authorized;
  const update = useCallback(
    (id: string, patch: Partial<UploadItem>) =>
      setItems((old) =>
        old.map((i) =>
          i.id === id && i.state !== 'cancelled' ? { ...i, ...patch } : i,
        ),
      ),
    [],
  );
  useEffect(() => {
    if (authorized === null) return;
    if (authorized) {
      let saved: any[] = [];
      try {
        saved = JSON.parse(localStorage.getItem(queueKey) || '[]');
      } catch {}
      if (Array.isArray(saved))
        setItems((current) =>
          current.length
            ? current
            : saved
                .filter(
                  (i) =>
                    typeof i.id === 'string' &&
                    typeof i.name === 'string' &&
                    Number.isSafeInteger(i.size),
                )
                .slice(0, 1000)
                .map((i) => ({
                  ...i,
                  state: i.uploadId ? 'processing' : 'reselect',
                })),
        );
    } else {
      generation.current++;
      active.current.forEach((c) => c.abort());
      active.current.clear();
      setItems([]);
      try {
        localStorage.removeItem(queueKey);
      } catch {}
    }
  }, [authorized]);
  useEffect(() => {
    if (authorized) persist(items);
  }, [items, authorized]);
  useEffect(() => {
    if (!authorized) return;
    const candidates = items
      .filter((i) => i.state === 'queued' && !active.current.has(i.id))
      .slice(0, 3 - active.current.size);
    for (const item of candidates) {
      const controller = new AbortController(),
        epoch = generation.current;
      active.current.set(item.id, controller);
      update(item.id, { state: 'uploading', progress: 0, serverState: undefined, error: undefined });
      void (async () => {
        try {
          let upload = item.uploadId
            ? await api.getStorageUpload(item.uploadId, controller.signal)
            : await api.initializeStorageUpload(item, item.folderId, item.id);
          if (epoch !== generation.current) return;
          update(item.id, { uploadId: upload.id });
          if (upload.state === 'failed')
            upload = await api.retryStorageUpload(upload.id);
          if (
            ['awaiting_bytes', 'receiving', 'failed'].includes(upload.state)
          ) {
            if (!item.file) {
              update(item.id, {
                state: 'reselect',
                error: 'Reselect this file to restart the transfer.',
              });
              return;
            }
            upload = await api.transferStorageUpload(
              upload.id,
              item.file,
              controller.signal,
              (value) => update(item.id, { progress: value }),
            );
          }
          if (epoch !== generation.current || controller.signal.aborted) return;
          update(item.id, {
            state:
              upload.state === 'ready'
                ? 'ready'
                : ['cancelled', 'expired'].includes(upload.state)
                  ? 'cancelled'
                  : 'processing',
            progress: 100,
            serverState: upload.state,
          });
          api.notifyStorageChanged();
        } catch (e: any) {
          if (epoch !== generation.current) return;
          update(item.id, {
            state: e.name === 'AbortError' ? 'paused' : 'failed',
            error: e.name === 'AbortError' ? undefined : e.message,
          });
        } finally {
          active.current.delete(item.id);
          if (epoch === generation.current) setItems((v) => [...v]);
        }
      })();
    }
  }, [items, authorized, update]);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    let running = false;
    const poll = async () => {
      if (running || document.visibilityState === 'hidden') return;
      running = true;
      try {
        const pending = itemsRef.current
          .filter((i) => i.state === 'processing' && i.uploadId)
          .slice(0, 50);
        if (!pending.length) return;
        const response = await api.getStorageUploads(
          pending.map((i) => i.uploadId!),
          controller.signal,
        );
        for (const item of pending) {
          const status = response.uploads.find((s) => s.id === item.uploadId);
          if (controller.signal.aborted) return;
          if (!status) {
            update(item.id, {
              state: 'failed',
              error: 'Upload session is no longer available.',
            });
            continue;
          }
          if (status.state === 'ready') {
            update(item.id, {
              state: 'ready',
              progress: 100,
              file: undefined,
              error: undefined,
              serverState: status.state,
            });
            api.notifyStorageChanged();
          } else if (status.state === 'failed') {
            update(item.id, {
              state: 'failed',
              error: status.error || 'Server processing failed. Retry this upload.',
              serverState: status.state,
            });
          } else if (
            ['awaiting_bytes', 'receiving'].includes(status.state)
          )
            update(item.id, {
              state: item.file ? 'paused' : 'reselect',
              error: status.error || 'Reselect the original file to continue.',
            });
          else if (['queued', 'storing', 'cancel_requested'].includes(status.state))
            update(item.id, { progress: 100, serverState: status.state, error: status.error || undefined });
          else if (['cancelled', 'expired'].includes(status.state))
            update(item.id, { state: 'cancelled' });
        }
      } catch (e: any) {
        if (e.status === 401) setAuthorized(false);
      } finally {
        running = false;
      }
    };
    const timer = setInterval(() => void poll(), 2000);
    void poll();
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [authorized, update]);
  const enqueue = useCallback(
    async (files: File[], folderId: string | null) => {
      if (!authorizedRef.current)
        throw new Error('Unlock Storage to upload files');
      if (files.length + itemsRef.current.length > 1000)
        throw new Error('The upload queue holds at most 1,000 files');
      const directoryMap = new Map<string, string>();
      const prepared: UploadItem[] = [];
      for (const file of files) {
        const parts = (file.webkitRelativePath || file.name).split('/');
        let parent = folderId,
          path = '';
        for (const part of parts.slice(0, -1)) {
          if (!part || ['.', '..'].includes(part))
            throw new Error('Invalid folder path');
          path += `/${part}`;
          if (!directoryMap.has(path)) {
            const result = await api.createStorageFolder(part, parent);
            directoryMap.set(path, result.folder.id);
          }
          parent = directoryMap.get(path)!;
        }
        prepared.push({
          id: crypto.randomUUID(),
          name: file.name,
          size: file.size,
          type: file.type,
          lastModified: file.lastModified,
          folderId: parent,
          file,
          state: 'queued',
          progress: 0,
        });
      }
      setItems((old) => [...old, ...prepared]);
      api.notifyStorageChanged();
    },
    [],
  );
  const pause = (id: string) => {
    active.current.get(id)?.abort();
    update(id, { state: 'paused' });
  };
  const retry = (id: string, file?: File) => {
    const item = itemsRef.current.find((i) => i.id === id);
    if (!item) return;
    if (
      file &&
      (file.name !== item.name ||
        file.size !== item.size ||
        file.lastModified !== item.lastModified)
    ) {
      toast.error(
        'Select the same original file (name, size and modification date must match).',
      );
      return;
    }
    update(id, {
      ...(file ? { file } : {}),
      state: !file && !item.file && !item.uploadId ? 'reselect' : 'queued',
      error: undefined,
    });
  };
  const cancel = (id: string) => {
    const item = itemsRef.current.find((i) => i.id === id);
    active.current.get(id)?.abort();
    update(id, { state: 'cancelled', file: undefined });
    if (item?.uploadId)
      void api
        .cancelStorageUpload(item.uploadId)
        .then((result) => {
          // Completion can win a cancellation race; report the durable server result.
          setItems((previous) =>
            previous.map((current) =>
              current.id !== id
                ? current
                : {
                    ...current,
                    state:
                      result.state === 'ready'
                        ? 'ready'
                        : ['cancelled', 'expired'].includes(result.state)
                          ? 'cancelled'
                          : 'processing',
                    progress: result.state === 'ready' ? 100 : current.progress,
                    serverState: result.state,
                    error:
                      result.state === 'cancel_requested'
                        ? 'Cancellation requested; waiting for the server.'
                        : undefined,
                  },
            ),
          );
          api.notifyStorageChanged();
        })
        .catch((e) => {
          setItems((previous) =>
            previous.map((current) =>
              current.id === id
                ? {
                    ...current,
                    state: 'failed',
                    error:
                      'Cancellation was not confirmed. Retry to check server status.',
                  }
                : current,
            ),
          );
          toast.error(e.message);
        });
  };
  return (
    <Context.Provider
      value={{
        items,
        enqueue,
        pause,
        retry,
        cancel,
        setAuthorized,
        clear: () =>
          setItems((v) =>
            v.filter((i) => !['ready', 'cancelled'].includes(i.state)),
          ),
      }}
    >
      {children}
    </Context.Provider>
  );
}
export const useStorageUploads = () => {
  const context = useContext(Context);
  if (!context) throw new Error('StorageUploadsProvider is required');
  return context;
};

function UploadProgress({ item }: { item: UploadItem }) {
  const processing = item.state === 'processing';
  const percent = Math.max(0, Math.min(100, Number.isFinite(item.progress) ? item.progress : 0));
  const determinate = ['uploading', 'paused', 'ready'].includes(item.state);
  const status = {
    queued: 'Waiting to upload',
    uploading: 'Uploading file',
    processing: item.serverState === 'queued'
      ? item.error ? 'Retrying server processing' : 'Queued for processing'
      : item.serverState === 'storing'
        ? 'Saving to storage'
        : item.serverState === 'cancel_requested' ? 'Cancelling upload' : 'Checking upload status',
    paused: 'Upload paused',
    reselect: 'Reselect file',
    failed: 'Upload failed',
    ready: 'Ready',
    cancelled: 'Cancelled',
  }[item.state];
  return (
    <div className="mt-2.5" data-upload-state={item.state}>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className={`flex min-w-0 items-center gap-1.5 ${item.state === 'ready' ? 'text-success' : item.state === 'failed' ? 'text-error' : 'text-base-content/70'}`}>
          {processing && <LoaderCircle size={12} className="shrink-0 motion-safe:animate-spin" aria-hidden="true" />}
          {item.state === 'ready' && <CheckCircle2 size={12} aria-hidden="true" />}
          {item.state === 'failed' && <CircleAlert size={12} aria-hidden="true" />}
          <span>{status}</span>
        </span>
        {determinate && <span className="shrink-0 tabular-nums text-base-content/70">{percent}%</span>}
      </div>
      <div
        role="progressbar"
        aria-label={`Upload progress for ${item.name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={determinate ? percent : undefined}
        aria-valuetext={status}
        className="storage-upload-track"
        data-state={item.state}
      >
        <span className="storage-upload-fill" style={processing ? undefined : { width: `${percent}%` }} />
      </div>
      {item.state === 'uploading' && <p className="mt-1.5 text-[11px] tabular-nums text-base-content/70">{formatStorageBytes(Math.round(item.size * percent / 100))} of {formatStorageBytes(item.size)} transferred</p>}
      {processing && <p className="mt-1.5 text-[11px] text-base-content/70">{['queued', 'storing'].includes(item.serverState || '') ? 'File transferred · waiting for server confirmation' : 'Waiting for server confirmation'}</p>}
      {item.error && <p role="status" className={`mt-2 text-xs ${processing ? 'text-warning' : 'text-error'}`}>{item.error}</p>}
    </div>
  );
}

export function StorageUploadManager() {
  const { items, pause, retry, cancel, clear } = useStorageUploads(),
    [open, setOpen] = useState(true),
    input = useRef<HTMLInputElement>(null),
    [reselect, setReselect] = useState('');
  if (!items.length) return null;
  return (
    <section
      aria-label="Storage uploads"
      className="storage-upload-manager rounded-box border border-base-300 bg-base-100 text-base-content shadow-xl"
    >
      <div className="flex items-center gap-2 p-3">
        <UploadCloud size={16} className="text-primary" />
        <button
          className="flex-1 text-left text-sm font-medium"
          onClick={() => setOpen(!open)}
        >
          Uploads · {items.filter((i) => i.state === 'ready').length}/
          {items.length} ready
        </button>
        <Button
          size="icon"
          variant="ghost"
          aria-label={open ? 'Collapse uploads' : 'Expand uploads'}
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Clear finished uploads"
          onClick={clear}
        >
          <X size={15} />
        </Button>
      </div>
      {open && (
        <div className="max-h-64 overflow-auto">
          {items.map((item) => (
            <div
              key={item.id}
              className="border-t border-base-300 p-3"
            >
              <div className="flex items-center gap-2">
                <span
                  className="min-w-0 flex-1 truncate text-sm"
                  title={item.name}
                >
                  {item.name}
                </span>
                <span className="text-xs text-base-content/70">
                  {formatStorageBytes(item.size)}
                </span>
                {['queued', 'uploading'].includes(item.state) && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Pause ${item.name}`}
                    onClick={() => pause(item.id)}
                  >
                    <Pause size={14} />
                  </Button>
                )}
                {['paused', 'failed', 'reselect'].includes(item.state) && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Retry ${item.name}`}
                    onClick={() => {
                      if (!item.file && item.state === 'reselect') {
                        setReselect(item.id);
                        input.current?.click();
                      } else retry(item.id);
                    }}
                  >
                    {item.state === 'paused' ? (
                      <Play size={14} />
                    ) : (
                      <RotateCw size={14} />
                    )}
                  </Button>
                )}
                {!['ready', 'cancelled'].includes(item.state) && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Cancel ${item.name}`}
                    onClick={() => cancel(item.id)}
                  >
                    <X size={14} />
                  </Button>
                )}
              </div>
              <UploadProgress item={item} />
            </div>
          ))}
        </div>
      )}
      <input
        ref={input}
        type="file"
        hidden
        onChange={(e) => {
          if (e.target.files?.[0]) retry(reselect, e.target.files[0]);
          e.target.value = '';
        }}
      />
    </section>
  );
}
