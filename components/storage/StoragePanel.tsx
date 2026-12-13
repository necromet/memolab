import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import { toast } from 'sonner';
import {
  HardDrive,
  Folder,
  FolderPlus,
  Upload,
  File,
  Download,
  Trash2,
  RotateCcw,
  Grid2X2,
  List,
  Search,
  Home,
  Layers,
  Share2,
  MoreHorizontal,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { SelectField, SelectOption } from '../ui/select-field';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '../ui/dropdown-menu';
import type {
  StorageFile,
  StorageFolder,
  StorageProject,
  StorageTarget,
  StorageStatus,
  StorageUsage,
  StorageShare,
} from '../../lib/storage/contracts';
import { formatStorageBytes } from '../../lib/storage/contracts';
import * as api from '../../services/storageService';
import { useStorageUploads } from './StorageUploads';
import StoragePreview from './StoragePreview';
import './storage.css';

export interface StorageShellProps {
  onSidebarControls?: (content: React.ReactNode) => void;
  onHeaderControls?: (content: React.ReactNode) => void;
  onTitleChange?: (title: string | null) => void;
}
type DialogState = {
  kind:
    | 'folder'
    | 'rename-file'
    | 'rename-folder'
    | 'move'
    | 'project'
    | 'edit-project'
    | 'add-project'
    | 'share'
    | 'delete'
    | 'delete-project'
    | 'folder-color';
  file?: StorageFile;
  folder?: StorageFolder;
  project?: StorageProject;
  targets?: StorageTarget[];
};
export default function StoragePanel({
  onSidebarControls,
  onHeaderControls,
  onTitleChange,
}: StorageShellProps) {
  const location = useLocation(),
    navigate = useNavigate(),
    [params, setParams] = useSearchParams();
  const folderId =
    location.pathname.match(/^\/storage\/folders\/([^/]+)/)?.[1] || null;
  const projectId =
    location.pathname.match(/^\/storage\/projects\/([^/]+)/)?.[1] || null;
  const trash = location.pathname === '/storage/trash',
    projectList = location.pathname === '/storage/projects';
  const home =
    !folderId &&
    !projectId &&
    !trash &&
    !projectList &&
    params.get('view') !== 'drive';
  const search = params.get('search') || '',
    sort = params.get('sort') || 'updated',
    offset = Number(params.get('offset') || 0),
    grid = params.get('layout') !== 'list';
  const [files, setFiles] = useState<StorageFile[]>([]),
    [folders, setFolders] = useState<StorageFolder[]>([]),
    [trashFolders, setTrashFolders] = useState<StorageFolder[]>([]),
    [projects, setProjects] = useState<StorageProject[]>([]);
  const [status, setStatus] = useState<StorageStatus | null>(null),
    [usage, setUsage] = useState<StorageUsage | null>(null),
    [next, setNext] = useState<number | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set()),
    [dialog, setDialog] = useState<DialogState | null>(null),
    [name, setName] = useState(''),
    [description, setDescription] = useState(''),
    [destination, setDestination] = useState(''),
    [saving, setSaving] = useState(false),
    [shareUrl, setShareUrl] = useState(''),
    [shares, setShares] = useState<StorageShare[]>([]),
    [preview, setPreview] = useState<StorageFile | null>(null),
    [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null),
    folderInput = useRef<HTMLInputElement>(null),
    request = useRef(0),
    { enqueue } = useStorageUploads();
  const project = projects.find((p) => p.id === projectId),
    currentFolder = folders.find((f) => f.id === folderId);
  const refresh = useCallback(async () => {
    const sequence = ++request.current;
    setLoading(true);
    setError('');
    try {
      const state = await api.storageStatus();
      if (sequence !== request.current) return;
      setStatus(state);
      if (!state.enabled || !state.schema || state.error) {
        setError(state.error || 'Storage is unavailable');
        setFiles([]);
        return;
      }
      const [listing, folderData, projectData, usageData] = await Promise.all([
        trash
          ? api.storageTrash(offset)
          : api.storageFiles({
              folderId: folderId || undefined,
              projectId: projectId || undefined,
              search: search || undefined,
              sort,
              offset,
              all: home ? '1' : undefined,
            }),
        api.storageFolders(),
        api.storageProjects(),
        api.storageUsage(),
      ]);
      if (sequence !== request.current) return;
      setFiles(listing.files);
      setNext(listing.nextOffset);
      setTrashFolders(
        'folders' in listing ? (listing.folders as StorageFolder[]) : [],
      );
      setFolders(folderData.folders);
      setProjects(projectData.projects);
      setUsage(usageData);
      if (folderData.truncated)
        toast.info('The folder tree displays its first 1,000 folders.');
    } catch (e: any) {
      if (sequence === request.current) setError(e.message);
    } finally {
      if (sequence === request.current) setLoading(false);
    }
  }, [folderId, projectId, trash, search, sort, offset, home]);
  useEffect(() => {
    void refresh();
    const listener = () => void refresh();
    window.addEventListener('memolab_storage_changed', listener);
    return () => {
      request.current++;
      window.removeEventListener('memolab_storage_changed', listener);
    };
  }, [refresh]);
  useEffect(() => {
    if (!status?.enabled || !status.schema || status.error) return;
    const controller = new AbortController();
    let running = false;
    const checkWorker = async () => {
      if (running || document.visibilityState === 'hidden') return;
      running = true;
      try {
        const current = await api.storageStatus(controller.signal);
        if (!controller.signal.aborted && current.enabled && current.schema && !current.error)
          setStatus(previous => previous ? { ...previous, worker: current.worker } : previous);
      } catch {
        // Retain the last health state during transient connection failures.
      } finally {
        running = false;
      }
    };
    const timer = window.setInterval(checkWorker, 15000);
    window.addEventListener('focus', checkWorker);
    document.addEventListener('visibilitychange', checkWorker);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', checkWorker);
      document.removeEventListener('visibilitychange', checkWorker);
    };
  }, [status?.enabled, status?.schema, status?.error]);
  useEffect(() => {
    setSelected(new Set());
  }, [location.pathname, search, offset]);
  const previewId = params.get('file');
  useEffect(() => {
    let active = true;
    if (previewId)
      api
        .storageRequest<{ file: StorageFile }>(
          `/files/${encodeURIComponent(previewId)}`,
        )
        .then((r) => {
          if (active) setPreview(r.file);
        })
        .catch((e) => {
          if (active) toast.error(e.message);
        });
    else setPreview(null);
    return () => {
      active = false;
    };
  }, [previewId]);
  const query = useCallback(
    (changes: Record<string, string | null>) => {
      setParams((old) => {
        const result = new URLSearchParams(old);
        for (const [key, value] of Object.entries(changes))
          if (value === null || value === '') result.delete(key);
          else result.set(key, value);
        return result;
      });
    },
    [setParams],
  );
  const open = useCallback((state: DialogState) => {
    setDialog(state);
    setName(
      state.file?.name || state.folder?.name || state.project?.name || '',
    );
    setDescription(state.project?.description || '');
    setDestination('');
    setShareUrl('');
  }, []);
  const selection = (): StorageTarget[] =>
    [...selected].map((key) => ({
      kind: key.startsWith('folder:') ? 'folder' : 'file',
      id: key.split(':')[1],
    }));
  const toggle = (kind: 'file' | 'folder', id: string) =>
    setSelected((old) => {
      const next = new Set(old),
        key = `${kind}:${id}`;
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const perform = async (action: () => Promise<any>, message?: string) => {
    setSaving(true);
    try {
      const result = await action();
      if (result?.failed)
        toast.error(`${result.failed} item(s) could not be changed`);
      else if (message) toast.success(message);
      setSelected(new Set());
      await refresh();
      return result;
    } catch (e: any) {
      toast.error(e.message);
      throw e;
    } finally {
      setSaving(false);
    }
  };
  const addFiles = async (chosen: FileList | null) => {
    if (!chosen) return;
    try {
      await enqueue(Array.from(chosen), folderId);
    } catch (e: any) {
      toast.error(e.message);
    }
  };
  const header = (
    <div className="storage-toolbar">
      <HardDrive size={18} className="shrink-0 text-primary" />
      <Link to="/storage" className="text-sm font-semibold">
        Storage
      </Link>
      {(currentFolder || project || trash || projectList) && (
        <>
          <ChevronRight size={14} />
          <span className="max-w-40 truncate text-sm">
            {currentFolder?.name ||
              project?.name ||
              (trash ? 'Trash' : 'Projects')}
          </span>
        </>
      )}
      <div className="relative ml-auto flex min-w-0 flex-1 items-center">
        <Search size={14} className="pointer-events-none absolute left-2.5 text-base-content/65" />
        <Input
          aria-label="Search Storage"
          value={search}
          onChange={(e) => query({ search: e.target.value, offset: null })}
          placeholder="Search files"
          className="input-sm pl-8"
        />
      </div>
      <Button
        size="icon"
        variant="ghost"
        aria-label="Refresh Storage"
        onClick={() => void refresh()}
      >
        <RefreshCw size={16} />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label={grid ? 'Use list view' : 'Use grid view'}
        onClick={() => query({ layout: grid ? 'list' : 'grid' })}
      >
        {grid ? <List size={16} /> : <Grid2X2 size={16} />}
      </Button>
      {!trash && (
        <>
          <Button
            size="sm"
            variant="outline"
            onClick={() => open({ kind: 'folder' })}
          >
            <FolderPlus size={15} />
            <span className="hidden sm:inline">New folder</span>
          </Button>
          <Button size="sm" onClick={() => fileInput.current?.click()}>
            <Upload size={15} />
            Upload
          </Button>
        </>
      )}
    </div>
  );
  const nav = (
    <nav className="storage-navigation" aria-label="Storage navigation">
      <Link to="/storage" aria-current={home ? 'page' : undefined}>
        <Home size={16} />
        Home
      </Link>
      <Link
        to="/storage?view=drive"
        aria-current={
          !home && !folderId && !projectId && !trash && !projectList
            ? 'page'
            : undefined
        }
      >
        <HardDrive size={16} />
        Drive
      </Link>
      <Link
        to="/storage/projects"
        aria-current={projectList ? 'page' : undefined}
      >
        <Layers size={16} />
        Projects
      </Link>
      <Link to="/storage/trash" aria-current={trash ? 'page' : undefined}>
        <Trash2 size={16} />
        Trash
      </Link>
      <h3>Folders</h3>
      {folders.map((folder) => {
        let depth = 0,
          parent = folder.parentId;
        while (parent && depth < 12) {
          depth++;
          parent = folders.find((f) => f.id === parent)?.parentId || null;
        }
        return (
          <Link
            key={folder.id}
            to={`/storage/folders/${folder.id}`}
            aria-current={folderId === folder.id ? 'page' : undefined}
            style={{ paddingLeft: 12 + depth * 12 }}
          >
            <Folder size={15} style={{ color: folder.color }} />
            <span className="truncate">{folder.name}</span>
          </Link>
        );
      })}
      <h3>Projects</h3>
      {projects.map((p) => (
        <Link
          key={p.id}
          to={`/storage/projects/${p.id}`}
          aria-current={projectId === p.id ? 'page' : undefined}
        >
          <Layers size={15} style={{ color: p.color }} />
          <span className="truncate">{p.name}</span>
        </Link>
      ))}
      <Button
        size="sm"
        variant="ghost"
        className="mt-2"
        onClick={() => open({ kind: 'project' })}
      >
        New project
      </Button>
      {usage && (
        <div className="mt-6 px-3 text-xs text-base-content/70">
          <progress
            className="progress progress-primary mb-2 h-1.5 w-full"
            value={usage.usedBytes + usage.reservedBytes}
            max={usage.quotaBytes}
          />
          <p>
            {formatStorageBytes(usage.usedBytes)} of{' '}
            {formatStorageBytes(usage.quotaBytes)}
          </p>
          {!!usage.noteArtifactBytes && <p>{formatStorageBytes(usage.noteArtifactBytes)} used by Memo artifacts</p>}
          {usage.reservedBytes > 0 && (
            <p>
              {formatStorageBytes(usage.reservedBytes)} reserved for uploads
            </p>
          )}
        </div>
      )}
    </nav>
  );
  useEffect(() => {
    onHeaderControls?.(header);
  }, [
    onHeaderControls,
    search,
    grid,
    currentFolder,
    project,
    trash,
    projectList,
    refresh,
  ]);
  useEffect(() => {
    onSidebarControls?.(nav);
  }, [
    onSidebarControls,
    folders,
    projects,
    usage,
    home,
    folderId,
    projectId,
    trash,
    projectList,
  ]);
  useEffect(
    () => () => {
      onHeaderControls?.(null);
      onSidebarControls?.(null);
      onTitleChange?.(null);
    },
    [onHeaderControls, onSidebarControls, onTitleChange],
  );
  useEffect(() => {
    const title = currentFolder?.name || project?.name || (trash ? 'Trash' : (projectList ? 'Projects' : null));
    onTitleChange?.(title);
  }, [onTitleChange, currentFolder, project, trash, projectList]);
  useEffect(() => {
    if (dialog?.kind === 'share')
      void api
        .storageShares()
        .then((r) => setShares(r.shares))
        .catch((e) => toast.error(e.message));
  }, [dialog]);
  const visibleFolders = trash
    ? trashFolders
    : home || projectList || projectId || search
      ? []
      : folders.filter((f) => f.parentId === folderId);
  const targets =
    dialog?.targets ||
    (dialog?.file
      ? [{ kind: 'file' as const, id: dialog.file.id }]
      : dialog?.folder
        ? [{ kind: 'folder' as const, id: dialog.folder.id }]
        : selection());
  const submit = async () => {
    if (!dialog) return;
    try {
      if (dialog.kind === 'share') {
        const result = await perform(() =>
          api.createStorageShare(
            targets[0],
            destination
              ? new Date(
                  Date.now() + Number(destination) * 86400000,
                ).toISOString()
              : undefined,
          ),
        );
        setShareUrl(new URL(result.url, window.location.origin).href);
        setShares((await api.storageShares()).shares);
        return;
      }
      await perform(async () => {
        if (dialog.kind === 'folder')
          return api.createStorageFolder(name, folderId);
        if (dialog.kind === 'rename-file')
          return api.saveStorageFile(dialog.file!, { name });
        if (dialog.kind === 'rename-folder')
          return api.saveStorageFolder(dialog.folder!, { name });
        if (dialog.kind === 'folder-color')
          return api.saveStorageFolder(dialog.folder!, { color: name });
        if (dialog.kind === 'project' || dialog.kind === 'edit-project')
          return api.saveStorageProject({ name, description }, dialog.project);
        if (dialog.kind === 'delete-project')
          return api.deleteStorageProject(dialog.project!.id);
        if (dialog.kind === 'add-project') {
          if (!destination) throw new Error('Choose a project');
          return api.changeStorageProjectItems(destination, targets);
        }
        if (dialog.kind === 'delete')
          return api.storageOperation('delete', targets);
        if (dialog.kind === 'move') {
          for (const t of targets) {
            if (t.kind === 'file') {
              const f = files.find((f) => f.id === t.id);
              if (f)
                await api.saveStorageFile(f, { folderId: destination || null });
            } else {
              const f = folders.find((f) => f.id === t.id);
              if (f)
                await api.saveStorageFolder(f, {
                  parentId: destination || null,
                });
            }
          }
        }
      }, 'Saved');
      setDialog(null);
    } catch {}
  };
  const menu = (file?: StorageFile, folder?: StorageFolder) => (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          aria-label={`Actions for ${file?.name || folder?.name}`}
        >
          <MoreHorizontal size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {trash ? (
          <>
            <DropdownMenuItem
              onSelect={() =>
                void perform(
                  () =>
                    api.storageOperation('restore', [
                      file
                        ? { kind: 'file', id: file.id }
                        : { kind: 'folder', id: folder!.id },
                    ]),
                  'Restored',
                ).catch(() => {})
              }
            >
              Restore
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => open({ kind: 'delete', file, folder })}
            >
              Delete permanently
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem
              onSelect={() =>
                open({
                  kind: file ? 'rename-file' : 'rename-folder',
                  file,
                  folder,
                })
              }
            >
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => open({ kind: 'move', file, folder })}
            >
              Move
            </DropdownMenuItem>
            {folder && (
              <DropdownMenuItem
                onSelect={() => {
                  open({ kind: 'folder-color', folder });
                  setName(folder.color);
                }}
              >
                Change color
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() => open({ kind: 'add-project', file, folder })}
            >
              Add to project
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => open({ kind: 'share', file, folder })}
            >
              Share
            </DropdownMenuItem>
            {projectId && (
              <DropdownMenuItem
                onSelect={() =>
                  void perform(
                    () =>
                      api.changeStorageProjectItems(
                        projectId,
                        [
                          file
                            ? { kind: 'file', id: file.id }
                            : { kind: 'folder', id: folder!.id },
                        ],
                        true,
                      ),
                    'Removed from project',
                  ).catch(() => {})
                }
              >
                Remove from project
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() =>
                void perform(
                  () =>
                    api.storageOperation('trash', [
                      file
                        ? { kind: 'file', id: file.id }
                        : { kind: 'folder', id: folder!.id },
                    ]),
                  'Moved to trash',
                ).catch(() => {})
              }
            >
              Move to trash
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <div
      className="storage-workspace flex h-full min-h-0 flex-col"
      onDragOver={(e) => {
        if (!trash) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node))
          setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!trash) void addFiles(e.dataTransfer.files);
      }}
    >
      {!onHeaderControls && (
        <div className="border-b border-base-300 p-3">{header}</div>
      )}
      <div className="flex-1 overflow-auto p-4 md:p-6">
        {dragging && (
          <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-box border-2 border-dashed border-primary bg-base-100/90 text-base-content">
            Drop files to upload
          </div>
        )}
        {!status?.worker && status?.enabled && !error && (
          <div
            role="status"
            className="alert alert-warning alert-soft mb-4 rounded-box text-sm"
          >
            <span>
              The Storage worker is offline. Uploaded files will stay queued until
              it starts.
            </span>
          </div>
        )}
        {error ? (
          <div
            role="alert"
            className="card border border-base-300 bg-base-100 p-6"
          >
            <h2 className="mb-2 font-semibold">Storage unavailable</h2>
            <p className="mb-4 text-sm text-base-content/70">{error}</p>
            <Button onClick={() => void refresh()}>Retry</Button>
          </div>
        ) : (
          <>
            {home && !search && (
              <>
                <div className="mb-6 flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs uppercase tracking-widest text-base-content/65">
                      Your shared workspace
                    </p>
                    <h1 className="mt-2 text-2xl font-semibold">
                      Everything in one place
                    </h1>
                    <p className="mt-2 text-sm text-base-content/70">
                      Upload, organize, and share your files.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => folderInput.current?.click()}
                  >
                    Upload folder
                  </Button>
                </div>
                <div className="mb-7 stats stats-vertical sm:stats-horizontal w-full border border-base-300 bg-base-200/40">
                  {[
                    [
                      'Storage used',
                      usage ? formatStorageBytes(usage.usedBytes) : '…',
                    ],
                    ['Files', String(usage?.fileCount ?? 0)],
                    ['Projects', String(projects.length)],
                  ].map(([label, value]) => (
                    <div key={label} className="stat p-4">
                      <div className="stat-title text-xs text-base-content/70">{label}</div>
                      <div className="stat-value mt-1 text-xl font-semibold">{value}</div>
                    </div>
                  ))}
                </div>
                <h2 className="mb-3 text-sm font-medium">Recent files</h2>
              </>
            )}
            {folderId && (
              <div className="breadcrumbs mb-4 text-xs text-base-content/65 py-0">
                <ul>
                  <li>
                    <Link to="/storage?view=drive">Drive</Link>
                  </li>
                  {(() => {
                    const path: StorageFolder[] = [];
                    let f = currentFolder;
                    while (f && path.length < 64) {
                      path.unshift(f);
                      f = folders.find((p) => p.id === f!.parentId);
                    }
                    return path.map((f) => (
                      <li key={f.id}>
                        <Link to={`/storage/folders/${f.id}`}>{f.name}</Link>
                      </li>
                    ));
                  })()}
                </ul>
              </div>
            )}
            {(projectList || projectId) && (
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <h1 className="text-xl font-semibold">
                    {project?.name || 'Projects'}
                  </h1>
                  {project?.description && (
                    <p className="mt-1 text-sm text-base-content/70">
                      {project.description}
                    </p>
                  )}
                </div>
                {project ? (
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline">Manage project</Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem
                        onSelect={() => open({ kind: 'edit-project', project })}
                      >
                        Edit project
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          open({ kind: 'delete-project', project })
                        }
                      >
                        Delete project
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <Button onClick={() => open({ kind: 'project' })}>
                    New project
                  </Button>
                )}
              </div>
            )}
            {trash && (
              <div className="mb-5">
                <h1 className="text-xl font-semibold">Trash</h1>
                <p className="mt-1 text-sm text-base-content/70">
                  Restore items or delete them permanently. Automatic retention
                  runs only when enabled by the host.
                </p>
              </div>
            )}
            {selected.size > 0 && (
              <div className="mb-4 flex flex-wrap items-center gap-2 rounded-box border border-base-300 bg-base-200 p-2">
                <span className="mr-auto text-sm">
                  {selected.size} selected
                </span>
                {trash ? (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={saving}
                      onClick={() =>
                        void perform(
                          () => api.storageOperation('restore', selection()),
                          'Restored',
                        ).catch(() => {})
                      }
                    >
                      <RotateCcw size={14} />
                      Restore
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() =>
                        open({ kind: 'delete', targets: selection() })
                      }
                    >
                      Delete permanently
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        open({ kind: 'move', targets: selection() })
                      }
                    >
                      Move
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        open({ kind: 'add-project', targets: selection() })
                      }
                    >
                      Add to project
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={saving}
                      onClick={() =>
                        void perform(
                          () => api.storageOperation('trash', selection()),
                          'Moved to trash',
                        ).catch(() => {})
                      }
                    >
                      <Trash2 size={14} />
                      Trash
                    </Button>
                  </>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelected(new Set())}
                >
                  Clear
                </Button>
              </div>
            )}
            {!projectList && (
              <div className="mb-3 flex items-center justify-between text-xs text-base-content/70">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-primary checkbox-xs"
                    aria-label="Select visible items"
                    checked={
                      files.length + visibleFolders.length > 0 &&
                      files.every((f) => selected.has(`file:${f.id}`)) &&
                      visibleFolders.every((f) =>
                        selected.has(`folder:${f.id}`),
                      )
                    }
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? new Set([
                              ...files.map((f) => `file:${f.id}`),
                              ...visibleFolders.map((f) => `folder:${f.id}`),
                            ])
                          : new Set(),
                      )
                    }
                  />
                  Select page
                </label>
                <div className="inline-flex items-center gap-1.5">
                  <span>Sort</span>
                  <SelectField
                    aria-label="Sort files"
                    value={sort}
                    onValueChange={(value) =>
                      query({ sort: value, offset: null })
                    }
                    density="compact"
                    className="w-28"
                  >
                    <SelectOption value="updated">Recent</SelectOption>
                    <SelectOption value="name">Name</SelectOption>
                    <SelectOption value="size">Size</SelectOption>
                  </SelectField>
                </div>
              </div>
            )}
            {loading && (
              <p role="status" className="mb-3 text-sm text-base-content/70 flex items-center gap-2">
                <span className="loading loading-spinner loading-xs" aria-hidden="true" />
                Loading files…
              </p>
            )}
            {projectList ? (
              <div className="storage-browser-grid">
                {projects.map((p) => (
                  <Link
                    key={p.id}
                    to={`/storage/projects/${p.id}`}
                    className="storage-file-card"
                  >
                    <Layers size={26} style={{ color: p.color }} />
                    <h2 className="mt-3 truncate font-medium">{p.name}</h2>
                    <p className="mt-1 line-clamp-2 text-xs text-base-content/70">
                      {p.description || 'File collection'}
                    </p>
                  </Link>
                ))}
              </div>
            ) : (
              <div
                className={
                  grid
                    ? 'storage-browser-grid'
                    : 'rounded-box border border-base-300'
                }
              >
                {visibleFolders.map((f) => (
                  <div
                    key={f.id}
                    className={grid ? 'storage-file-card' : 'storage-list-row'}
                    data-selected={selected.has(`folder:${f.id}`)}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        className="checkbox checkbox-primary checkbox-xs"
                        aria-label={`Select ${f.name}`}
                        checked={selected.has(`folder:${f.id}`)}
                        onChange={() => toggle('folder', f.id)}
                      />
                      <Folder
                        size={grid ? 30 : 20}
                        style={{ color: f.color }}
                      />
                      <button
                        className="min-w-0 flex-1 truncate text-left text-sm"
                        onClick={() =>
                          !trash && navigate(`/storage/folders/${f.id}`)
                        }
                      >
                        {f.name}
                      </button>
                      {menu(undefined, f)}
                    </div>
                  </div>
                ))}
                {files.map((f) => (
                  <div
                    key={f.id}
                    className={grid ? 'storage-file-card' : 'storage-list-row'}
                    data-selected={selected.has(`file:${f.id}`)}
                  >
                    <div className="flex w-full min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        className="checkbox checkbox-primary checkbox-xs"
                        aria-label={`Select ${f.name}`}
                        checked={selected.has(`file:${f.id}`)}
                        onChange={() => toggle('file', f.id)}
                      />
                      {!grid && <File size={18} />}
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate rounded-field px-1.5 py-1 -mx-1.5 text-left text-sm hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-primary cursor-pointer transition-colors"
                        title={f.name}
                        onClick={() => !trash && query({ file: f.id })}
                      >
                        {f.name}
                      </button>
                      {menu(f)}
                    </div>
                    {grid && (
                      <button
                        type="button"
                        className="mt-3 flex h-28 w-full items-center justify-center rounded-field bg-base-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                        aria-label={`Preview ${f.name}`}
                        disabled={trash}
                        onClick={() => query({ file: f.id })}
                      >
                        {f.thumbnailUrl && !trash ? (
                          <img loading="lazy" src={f.thumbnailUrl} alt="" className="h-full w-full object-contain" />
                        ) : (
                          <File size={32} className="text-base-content/65" />
                        )}
                      </button>
                    )}
                    <div
                      className={`flex items-center gap-2 text-xs text-base-content/70 ${grid ? 'mt-3' : 'ml-auto shrink-0'}`}
                    >
                      <span>{formatStorageBytes(f.size)}</span>
                      {!trash && (
                        <a
                          className="ui-icon-button btn btn-ghost btn-square btn-xs ml-auto"
                          href={`${f.contentUrl}?download=1`}
                          aria-label={`Download ${f.name}`}
                        >
                          <Download size={14} />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {!loading &&
              !files.length &&
              !visibleFolders.length &&
              !projectList && (
                <div className="flex flex-col items-center gap-3 py-16 text-center">
                  <Folder size={36} className="text-base-content/65" />
                  <h2 className="font-medium">
                    {trash
                      ? 'Trash is empty'
                      : search
                        ? 'No matching files'
                        : 'No files here yet'}
                  </h2>
                  <p className="max-w-sm text-sm text-base-content/70">
                    {trash
                      ? 'Deleted items will appear here.'
                      : search
                        ? 'Try another name.'
                        : 'Upload files or create a folder to get started.'}
                  </p>
                  {!trash && !search && (
                    <Button onClick={() => fileInput.current?.click()}>
                      Upload files
                    </Button>
                  )}
                </div>
              )}
            {!projectList && (
              <div className="mt-5 flex justify-between">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={offset === 0}
                  onClick={() =>
                    query({ offset: String(Math.max(0, offset - 50)) })
                  }
                >
                  Previous page
                </Button>
                {next !== null && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => query({ offset: String(next) })}
                  >
                    Next page
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInput}
        type="file"
        multiple
        {...({ webkitdirectory: '' } as any)}
        hidden
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <StoragePreview file={preview} onClose={() => query({ file: null })} />
      <Dialog
        open={!!dialog}
        onOpenChange={(value) => {
          if (!value && !saving) setDialog(null);
        }}
      >
        <DialogContent className="bg-base-100 text-base-content">
          <DialogHeader>
            <DialogTitle>
              {
                {
                  folder: 'New folder',
                  'rename-file': 'Rename file',
                  'rename-folder': 'Rename folder',
                  move: 'Move selected items',
                  project: 'New project',
                  'edit-project': 'Edit project',
                  'add-project': 'Add to project',
                  share: 'Share',
                  delete: 'Delete permanently',
                  'delete-project': 'Delete project',
                  'folder-color': 'Folder color',
                }[dialog?.kind || 'folder']
              }
            </DialogTitle>
            <DialogDescription>
              {dialog?.kind === 'share'
                ? 'Viewer links allow anyone with the link to read and download. Folder links also include future files added to that folder.'
                : dialog?.kind === 'delete'
                  ? 'This permanently deletes the selected items. Stored bytes are removed by the cleanup worker.'
                  : dialog?.kind === 'delete-project'
                    ? 'This removes the collection. Its files and folders remain in Storage.'
                    : 'Organize your shared workspace.'}
            </DialogDescription>
          </DialogHeader>
          {[
            'folder',
            'rename-file',
            'rename-folder',
            'project',
            'edit-project',
            'folder-color',
          ].includes(dialog?.kind || '') && (
            <label className="text-sm">
              {dialog?.kind === 'folder-color' ? 'Color' : 'Name'}
              <Input
                aria-label={
                  dialog?.kind === 'folder-color' ? 'Folder color' : 'Name'
                }
                type={dialog?.kind === 'folder-color' ? 'color' : 'text'}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-2"
                autoFocus
              />
            </label>
          )}
          {['project', 'edit-project'].includes(dialog?.kind || '') && (
            <label className="text-sm">
              Description
              <Input
                className="mt-2"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
          )}
          {dialog?.kind === 'move' && (
            <div className="space-y-2 text-sm">
              <span>Destination</span>
              <SelectField
                aria-label="Destination folder"
                className="w-full"
                value={destination}
                onValueChange={setDestination}
              >
                <SelectOption value="">Drive root</SelectOption>
                {folders.map((f) => (
                  <SelectOption key={f.id} value={f.id}>
                    {f.name}
                  </SelectOption>
                ))}
              </SelectField>
            </div>
          )}
          {dialog?.kind === 'add-project' && (
            <div className="space-y-2 text-sm">
              <span>Project</span>
              <SelectField
                aria-label="Choose project"
                className="w-full"
                value={destination}
                onValueChange={setDestination}
              >
                <SelectOption value="">Choose a project</SelectOption>
                {projects.map((p) => (
                  <SelectOption key={p.id} value={p.id}>
                    {p.name}
                  </SelectOption>
                ))}
              </SelectField>
            </div>
          )}
          {dialog?.kind === 'share' && (
            <>
              <div className="flex items-center gap-2 text-sm">
                <span>Link expiry</span>
                <SelectField
                  aria-label="Link expiry"
                  value={destination}
                  onValueChange={setDestination}
                  className="w-36"
                  density="compact"
                >
                  <SelectOption value="">Never</SelectOption>
                  <SelectOption value="1">1 day</SelectOption>
                  <SelectOption value="7">7 days</SelectOption>
                  <SelectOption value="30">30 days</SelectOption>
                </SelectField>
              </div>
              {shareUrl && (
                <div className="rounded-box border border-base-300 bg-base-200 p-3">
                  <p className="mb-2 text-xs">
                    Copy this link now. It is shown only once.
                  </p>
                  <Input readOnly aria-label="Share link" value={shareUrl} />
                  <Button
                    variant="outline"
                    size="xs"
                    className="mt-2"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(shareUrl)
                        .then(() => toast.success('Link copied'))
                        .catch(() =>
                          toast.error('Select and copy the link above'),
                        )
                    }
                  >
                    Copy link
                  </Button>
                </div>
              )}
              <div className="max-h-40 overflow-auto">
                {shares
                  .filter(
                    (s) =>
                      !s.revoked_at &&
                      (s.file_id === targets[0]?.id ||
                        s.folder_id === targets[0]?.id),
                  )
                  .map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center gap-2 border-t border-base-300 py-2 text-xs"
                    >
                      <Share2 size={13} />
                      <span className="flex-1">
                        Created {new Date(s.created_at).toLocaleDateString()} ·{' '}
                        {s.expires_at
                          ? 'expires ' +
                            new Date(s.expires_at).toLocaleDateString()
                          : 'no expiry'}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void api
                            .revokeStorageShare(s.id)
                            .then(() => api.storageShares())
                            .then((r) => {
                              setShares(r.shares);
                              setShareUrl('');
                            })
                            .catch((e) => toast.error(e.message))
                        }
                      >
                        Revoke
                      </Button>
                    </div>
                  ))}
              </div>
            </>
          )}
          <DialogFooter>
            <Button
              variant="cancel"
              disabled={saving}
              onClick={() => setDialog(null)}
            >
              Cancel
            </Button>
            <Button
              disabled={saving}
              variant={
                ['delete', 'delete-project'].includes(dialog?.kind || '')
                  ? 'destructive'
                  : 'default'
              }
              onClick={() => void submit()}
            >
              {saving
                ? 'Saving…'
                : dialog?.kind === 'share'
                  ? 'Create viewer link'
                  : dialog?.kind === 'delete'
                    ? 'Delete permanently'
                    : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
