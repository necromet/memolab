import React, { useState, useEffect } from 'react';
import { BookmarkPlus, AlertTriangle, AlertCircle } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { SavedDataView } from '../../types';
import { createDataProjectView, updateDataProjectView, type DataProjectError } from '../../services/dataProjectsService';

interface DataProjectViewDialogProps {
  open: boolean;
  mode: 'create' | 'update';
  projectId: string;
  sql: string;
  existingView: SavedDataView | null;
  onClose: () => void;
  onSaved: (view: SavedDataView, createdNew: boolean) => void;
  onReloadView?: () => Promise<void>;
}

export const DataProjectViewDialog: React.FC<DataProjectViewDialogProps> = ({
  open,
  mode,
  projectId,
  sql,
  existingView,
  onClose,
  onSaved,
  onReloadView,
}) => {
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (open) {
      setError(null);
      setErrorCode(undefined);
      setSubmitting(false);
      if (mode === 'update' && existingView) {
        setDisplayName(existingView.displayName);
      } else {
        setDisplayName(existingView ? `${existingView.displayName} (v2)` : '');
      }
    }
  }, [open, mode, existingView]);

  const handleSave = async (asNew: boolean) => {
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setError('Enter a saved view name.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setErrorCode(undefined);
    try {
      if (asNew || mode === 'create' || !existingView) {
        const view = await createDataProjectView(projectId, {
          displayName: trimmedName,
          sql: sql.trim(),
        });
        onSaved(view, true);
      } else {
        const view = await updateDataProjectView(projectId, existingView.id, {
          displayName: trimmedName,
          sql: sql.trim(),
          expectedRevision: existingView.revision,
        });
        onSaved(view, false);
      }
      onClose();
    } catch (err) {
      const dpErr = err as DataProjectError;
      setError(dpErr?.message || 'Could not save view.');
      setErrorCode(dpErr?.code);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookmarkPlus size={18} className="text-primary" />
            {mode === 'update' && existingView ? 'Save Saved View Changes' : 'Save Query as Reusable View'}
          </DialogTitle>
          <DialogDescription>
            {mode === 'update' && existingView
              ? `Updating "${existingView.displayName}" (revision ${existingView.revision}). Memos referencing it will detect the new revision.`
              : 'Save this read-only SELECT query as a managed PostgreSQL view that Memo can insert and refresh.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="dp-view-name">View Name</Label>
            <Input
              id="dp-view-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Average Price by Neighborhood"
              maxLength={120}
              disabled={submitting}
              autoFocus
            />
          </div>

          <div className="rounded-box border border-base-300 bg-base-200 p-2.5 max-h-36 overflow-auto">
            <pre className="text-xs font-mono whitespace-pre-wrap break-words text-base-content/75">
              {sql.trim()}
            </pre>
          </div>

          {error && (
            <div
              role="alert"
              className={`alert alert-soft rounded-box text-xs flex flex-col items-start gap-2 py-2.5 ${
                errorCode === 'view_schema_breaking_change' ? 'alert-warning' : 'alert-error'
              }`}
            >
              <div className="flex items-start gap-2">
                {errorCode === 'view_schema_breaking_change' ? <AlertTriangle size={14} className="mt-0.5 shrink-0" /> : <AlertCircle size={14} className="mt-0.5 shrink-0" />}
                <span>{error}</span>
              </div>
              {errorCode === 'view_schema_breaking_change' && (
                <p className="text-base-content/75">
                  Memo blocks removing, reordering, or changing column types on a saved view that is already embedded in memos. Create a new view to keep existing memos working.
                </p>
              )}
              {errorCode === 'stale_view_revision' && onReloadView && (
                <Button type="button" variant="outline" size="xs" onClick={() => void onReloadView()}>
                  Reload Latest View
                </Button>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="cancel" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          {errorCode === 'view_schema_breaking_change' ? (
            <Button
              type="button"
              onClick={() => void handleSave(true)}
              disabled={submitting || !displayName.trim()}
            >
              {submitting ? 'Saving new view…' : 'Save as New View'}
            </Button>
          ) : (
            <Button
              type="button"
              onClick={() => void handleSave(mode === 'create')}
              disabled={submitting || !displayName.trim() || !sql.trim()}
            >
              {submitting
                ? 'Saving view…'
                : mode === 'update'
                  ? 'Save Changes'
                  : 'Save View'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
