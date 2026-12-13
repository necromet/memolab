import React, { useEffect, useState } from 'react';
import { Database, AlertCircle, RefreshCw, Table as TableIcon, BarChart3, BookmarkCheck, Gauge, Upload } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { SelectField, SelectOption } from '@/components/ui/select-field';
import { MathCurveLoader } from '@/components/ui/math-curve-loader';
import { noteCellSourceVersion } from '@memolab/ui/note-document-data';
import { listNoteDataViews, refreshNoteDataView } from '../../services/dataProjectsService';
import type { NotesDataViewProjectGroup } from '../../types';
import type { SqlCellAttributes } from './tiptap-extensions/SqlCellNode';

interface NotesSavedViewDialogProps {
  isOpen: boolean;
  noteId: string;
  initialProjectId?: string;
  initialViewId?: string;
  initialViewMode?: 'chart' | 'table' | 'kpi';
  onClose: () => void;
  onSelected: (attrs: Partial<SqlCellAttributes>) => void;
  onUploadCsv?: () => void;
}

export const NotesSavedViewDialog: React.FC<NotesSavedViewDialogProps> = ({
  isOpen,
  noteId,
  initialProjectId,
  initialViewId,
  initialViewMode = 'table',
  onClose,
  onSelected,
  onUploadCsv,
}) => {
  const [projects, setProjects] = useState<NotesDataViewProjectGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [selectedViewId, setSelectedViewId] = useState<string>('');
  const [viewMode, setViewMode] = useState<'chart' | 'table' | 'kpi'>(initialViewMode);
  const [submitting, setSubmitting] = useState(false);

  const loadViews = async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const groups = await listNoteDataViews(noteId, signal);
      if (signal?.aborted) return;
      setProjects(groups);
      const preferredProject =
        (initialProjectId && groups.find(g => g.id === initialProjectId)) ||
        groups[0];
      if (preferredProject) {
        setSelectedProjectId(preferredProject.id);
        const preferredView =
          (initialViewId && preferredProject.views.find(v => v.id === initialViewId)) ||
          preferredProject.views[0];
        setSelectedViewId(preferredView?.id || '');
      } else {
        setSelectedProjectId('');
        setSelectedViewId('');
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || 'Could not load saved database views.');
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setViewMode(initialViewMode);
    const controller = new AbortController();
    void loadViews(controller.signal);
    return () => controller.abort();
  }, [isOpen, noteId, initialProjectId, initialViewId, initialViewMode]);

  const activeProject = projects.find(p => p.id === selectedProjectId) || null;
  const activeView = activeProject?.views.find(v => v.id === selectedViewId) || null;

  const handleInsert = async () => {
    if (!activeProject || !activeView || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const refreshed = await refreshNoteDataView(noteId, activeProject.id, activeView.id);
      const runSource = noteCellSourceVersion('sqlCell', {
        sourceKind: 'data-project-view',
        projectId: refreshed.projectId,
        viewId: refreshed.viewId,
        viewRevision: refreshed.viewRevision,
      });
      onSelected({
        sourceKind: 'data-project-view',
        projectId: refreshed.projectId,
        projectName: refreshed.projectName,
        viewId: refreshed.viewId,
        viewName: refreshed.viewName,
        viewRevision: refreshed.viewRevision,
        sql: '',
        connectionId: '',
        connectionName: '',
        chartTitle: refreshed.viewName,
        columns: refreshed.columns,
        rows: refreshed.rows,
        rowCount: refreshed.rowCount,
        executionTime: refreshed.executionTime,
        refreshedAt: refreshed.refreshedAt,
        refreshError: null,
        viewMode,
        run: {
          source: runSource,
          ...(refreshed.truncated ? { truncated: true } : {}),
        },
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to run saved database view.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={open => !open && !submitting && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Database size={18} style={{ color: 'var(--neon-color)' }} />
            Insert Saved Database View
          </DialogTitle>
          <DialogDescription>
            Choose a curated view from a Data Project. Memo fetches results via the project’s read-only viewer role and stores a static snapshot when published.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs" style={{ color: 'var(--text-400)' }}>
            <MathCurveLoader size={20} color="var(--text-400)" />
            <span>Loading saved database views…</span>
          </div>
        ) : error ? (
          <div className="space-y-3 py-2">
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-error/35 bg-error/10 px-3 py-2.5 text-xs text-error">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
            <div className="flex justify-end">
              <Button type="button" variant="outline" size="sm" onClick={() => void loadViews()} className="gap-1.5 text-xs">
                <RefreshCw size={12} /> Retry
              </Button>
            </div>
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-xl border px-4 py-6 text-center space-y-3" style={{ borderColor: 'var(--border-200)', backgroundColor: 'var(--bg-200)' }}>
            <p className="text-sm font-medium" style={{ color: 'var(--text-200)' }}>No saved database views available</p>
            <p className="text-xs" style={{ color: 'var(--text-400)' }}>
              Upload a CSV directly into a Managed Data Project to write live SQL, or save a SELECT view inside Database Explorer.
            </p>
            <div className="flex justify-center">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  if (onUploadCsv) onUploadCsv();
                  else {
                    onClose();
                    window.dispatchEvent(new CustomEvent('memolab:notes_open_csv_import'));
                  }
                }}
                className="gap-1.5 text-xs"
              >
                <Upload size={13} /> Upload CSV Dataset
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="notes-sv-project" className="text-xs font-medium text-base-content/75">
                Data Project
              </label>
              <SelectField
                id="notes-sv-project"
                aria-label="Data Project"
                value={selectedProjectId}
                onValueChange={nextId => {
                  setSelectedProjectId(nextId);
                  const nextGroup = projects.find(p => p.id === nextId);
                  setSelectedViewId(nextGroup?.views[0]?.id || '');
                }}
                disabled={submitting}
                density="compact"
                className="w-full text-xs"
              >
                {projects.map(project => (
                  <SelectOption key={project.id} value={project.id}>
                    {project.displayName} ({project.views.length} {project.views.length === 1 ? 'view' : 'views'})
                  </SelectOption>
                ))}
              </SelectField>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-base-content/75">Saved Views</span>
              <ScrollArea className="max-h-52 rounded-box border border-base-300">
                <div className="divide-y divide-base-300">
                  {activeProject?.views.map(view => {
                    const selected = view.id === selectedViewId;
                    return (
                      <button
                        key={view.id}
                        type="button"
                        onClick={() => setSelectedViewId(view.id)}
                        disabled={submitting}
                        className={`w-full flex items-start justify-between gap-2 px-3 py-2.5 text-left transition-colors cursor-pointer ${
                          selected ? 'bg-primary/10' : 'hover:bg-base-200'
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold truncate text-base-content">
                              {view.displayName}
                            </span>
                            <Badge variant="outline" className="text-[10px] font-mono">rev {view.revision}</Badge>
                          </div>
                          <div className="text-[11px] font-mono truncate text-base-content/70">
                            {view.columns.map(c => c.name).join(', ') || 'Columns inferred'}
                          </div>
                        </div>
                        {selected && <BookmarkCheck size={15} className="text-primary shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </div>
              </ScrollArea>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-base-content/75">Initial Display</span>
              <div className="inline-flex rounded-field border border-base-300 bg-base-200 p-0.5 gap-0.5">
                <Button
                  type="button"
                  size="sm"
                  variant={viewMode === 'table' ? 'secondary' : 'ghost'}
                  className="h-7 px-2.5 text-xs gap-1 cursor-pointer"
                  onClick={() => setViewMode('table')}
                >
                  <TableIcon size={13} /> Table
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={viewMode === 'chart' ? 'secondary' : 'ghost'}
                  className="h-7 px-2.5 text-xs gap-1 cursor-pointer"
                  onClick={() => setViewMode('chart')}
                >
                  <BarChart3 size={13} /> Chart
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={viewMode === 'kpi' ? 'secondary' : 'ghost'}
                  className="h-7 px-2.5 text-xs gap-1 cursor-pointer"
                  onClick={() => setViewMode('kpi')}
                >
                  <Gauge size={13} /> KPI
                </Button>
              </div>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button type="button" variant="cancel" onClick={onClose} disabled={submitting} className="cursor-pointer">
            Cancel
          </Button>
          {projects.length > 0 && (
            <Button
              type="button"
              onClick={() => void handleInsert()}
              disabled={loading || submitting || !activeView}
            >
              {submitting ? 'Loading view data…' : initialViewId ? 'Use Selected View' : 'Insert View'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
