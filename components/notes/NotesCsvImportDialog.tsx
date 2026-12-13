import React, { useEffect, useMemo, useState } from 'react';
import { Database, Plus, RefreshCw } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select-field';
import { MathCurveLoader } from '@/components/ui/math-curve-loader';
import { DataProjectImportDialog } from '../database/DataProjectImportDialog';
import { DatasetAlertBanner } from '../shared/DatasetModalPrimitives';
import {
  createDataProject,
  getDataProjectsStatus,
  listNoteDataProjects,
} from '../../services/dataProjectsService';
import type { DataProjectDataset, DataProjectStatus, NotesDataProjectGroup } from '../../types';

interface NotesCsvImportDialogProps {
  open: boolean;
  noteId: string;
  noteTitle?: string;
  activeProjectId?: string;
  initialFile?: File | null;
  onClose: () => void;
  onDatasetReady: (result: {
    projectId: string;
    projectName: string;
    dataset: DataProjectDataset;
    mode: 'create' | 'replace';
  }) => void;
}

export const NotesCsvImportDialog: React.FC<NotesCsvImportDialogProps> = ({
  open,
  noteId,
  noteTitle,
  activeProjectId,
  initialFile,
  onClose,
  onDatasetReady,
}) => {
  const [status, setStatus] = useState<DataProjectStatus | null>(null);
  const [projects, setProjects] = useState<NotesDataProjectGroup[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creatingProject, setCreatingProject] = useState(false);
  const [showNewProjectInput, setShowNewProjectInput] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');

  const loadState = async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const nextStatus = await getDataProjectsStatus(signal);
      if (signal?.aborted) return;
      setStatus(nextStatus);

      if (!nextStatus.enabled || !nextStatus.configured || !nextStatus.migrated) {
        setProjects([]);
        setSelectedProjectId('');
        return;
      }

      let groups = await listNoteDataProjects(noteId, signal);
      if (signal?.aborted) return;

      if (groups.length === 0) {
        const defaultName = (noteTitle || '').trim() || 'Memo Datasets';
        const created = await createDataProject({
          displayName: defaultName.slice(0, 120),
          description: 'Auto-created Data Project for Memo CSV imports',
        });
        if (signal?.aborted) return;
        groups = [
          {
            id: created.project.id,
            displayName: created.project.displayName,
            datasets: [],
            views: [],
          },
        ];
      }

      setProjects(groups);
      const preferred =
        (activeProjectId && groups.find((p) => p.id === activeProjectId)?.id) ||
        groups[0]?.id ||
        '';
      setSelectedProjectId(preferred);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || 'Could not prepare Data Projects for CSV import.');
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setShowNewProjectInput(false);
      setNewProjectName('');
      return;
    }
    const controller = new AbortController();
    void loadState(controller.signal);
    return () => controller.abort();
  }, [open, noteId, activeProjectId]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || null,
    [projects, selectedProjectId],
  );

  const handleCreateProject = async () => {
    const trimmed = newProjectName.trim();
    if (!trimmed || creatingProject) return;
    setCreatingProject(true);
    setError(null);
    try {
      const created = await createDataProject({ displayName: trimmed });
      const nextGroup: NotesDataProjectGroup = {
        id: created.project.id,
        displayName: created.project.displayName,
        datasets: [],
        views: [],
      };
      setProjects((prev) => [nextGroup, ...prev.filter((p) => p.id !== nextGroup.id)]);
      setSelectedProjectId(nextGroup.id);
      setNewProjectName('');
      setShowNewProjectInput(false);
    } catch (err: any) {
      setError(err?.message || 'Could not create Data Project.');
    } finally {
      setCreatingProject(false);
    }
  };

  if (!open) return null;

  const dataProjectsUnavailable =
    !loading && (error || !status?.enabled || !status?.configured || !status?.migrated || !status?.storageEnabled || !selectedProjectId);

  if (loading || dataProjectsUnavailable) {
    return (
      <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Database size={18} className="text-primary" />
              Import CSV into Memo
            </DialogTitle>
            <DialogDescription>
              CSV files are stored in a dedicated PostgreSQL Data Project schema so you can run SQL queries and build linked charts.
            </DialogDescription>
          </DialogHeader>

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-base-content/70">
              <MathCurveLoader size={20} color="currentColor" />
              <span>Preparing Data Project…</span>
            </div>
          ) : (
            <div className="space-y-3 py-2">
              <DatasetAlertBanner tone="danger">
                {error ||
                  (!status?.storageEnabled
                    ? 'Enable Lab Storage (STORAGE_ENABLED=true and start the storage worker) before uploading CSV datasets.'
                    : status?.error || 'Data Projects are not configured or migrated yet.')}
              </DatasetAlertBanner>
              <DialogFooter className="gap-2">
                <Button type="button" variant="cancel" onClick={onClose}>
                  Close
                </Button>
                <Button type="button" variant="outline" onClick={() => void loadState()} className="gap-1.5">
                  <RefreshCw size={13} aria-hidden="true" /> Retry
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    );
  }

  const projectSelector = (
    <div className="rounded-box border border-base-300 bg-base-200 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="notes-csv-project" className="text-xs font-medium text-base-content/85">
          Target Data Project Schema
        </label>
        <button
          type="button"
          onClick={() => setShowNewProjectInput((v) => !v)}
          className="btn btn-link btn-xs h-auto min-h-0 p-0 text-xs font-medium text-primary gap-1"
        >
          <Plus size={12} /> {showNewProjectInput ? 'Cancel new project' : 'New Data Project'}
        </button>
      </div>

      {showNewProjectInput ? (
        <div className="flex items-center gap-2">
          <Input
            value={newProjectName}
            onChange={(e) => setNewProjectName(e.target.value)}
            placeholder={`${noteTitle || 'Memo'} Analytics`}
            className="input-sm text-xs"
            disabled={creatingProject}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleCreateProject();
              }
            }}
          />
          <Button
            type="button"
            size="sm"
            onClick={() => void handleCreateProject()}
            disabled={!newProjectName.trim() || creatingProject}
            className="text-xs"
          >
            {creatingProject ? 'Creating…' : 'Create'}
          </Button>
        </div>
      ) : (
        <SelectField
          id="notes-csv-project"
          aria-label="Target Data Project"
          value={selectedProjectId}
          onValueChange={setSelectedProjectId}
          density="compact"
          className="w-full text-xs"
        >
          {projects.map((p) => (
            <SelectOption key={p.id} value={p.id}>
              {p.displayName} ({p.datasets.length} {p.datasets.length === 1 ? 'table' : 'tables'})
            </SelectOption>
          ))}
        </SelectField>
      )}
      <p className="text-[11px] text-base-content/70">
        Tables imported into the same Data Project can be joined directly in a single SQL query.
      </p>
    </div>
  );

  return (
    <DataProjectImportDialog
      open={open}
      projectId={selectedProjectId}
      status={status}
      initialFile={initialFile}
      existingDatasets={activeProject?.datasets.map((d) => ({ tableName: d.tableName, displayName: d.displayName }))}
      projectSelector={projectSelector}
      onClose={onClose}
      onImported={(dataset, meta) => {
        const resolvedId = meta?.projectId || selectedProjectId;
        const proj = projects.find((p) => p.id === resolvedId);
        onDatasetReady({
          projectId: resolvedId,
          projectName: proj?.displayName || activeProject?.displayName || 'Data Project',
          dataset,
          mode: meta?.mode || 'create',
        });
      }}
    />
  );
};
