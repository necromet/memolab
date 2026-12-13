import React, { useState, useEffect } from 'react';
import { FolderPlus, AlertCircle } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { DataProject } from '../../types';
import { createDataProject } from '../../services/dataProjectsService';

interface DataProjectCreateDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (project: DataProject) => void;
}

function makeKey() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `dp-create-${crypto.randomUUID()}`
    : `dp-create-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const DataProjectCreateDialog: React.FC<DataProjectCreateDialogProps> = ({
  open,
  onClose,
  onCreated,
}) => {
  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(makeKey);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setIdempotencyKey(makeKey());
      setError(null);
    } else {
      setDisplayName('');
      setDescription('');
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = displayName.trim();
    if (!trimmed) {
      setError('Enter a project name.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const { project } = await createDataProject({
        displayName: trimmed,
        description: description.trim() || undefined,
        idempotencyKey,
      });
      onCreated(project);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not create data project.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderPlus size={18} className="text-primary" />
            New Data Project
          </DialogTitle>
          <DialogDescription>
            Provision an isolated analytics schema and scoped SQL author and reader roles for CSV datasets and saved views.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="dp-create-name">Project Name</Label>
            <Input
              id="dp-create-name"
              value={displayName}
              onChange={(e) => { setDisplayName(e.target.value); setIdempotencyKey(makeKey()); }}
              placeholder="e.g. NYC Airbnb Listings"
              maxLength={120}
              autoFocus
              disabled={submitting}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dp-create-desc">Description (optional)</Label>
            <Textarea
              id="dp-create-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Notes or provenance context for this dataset workspace"
              rows={2}
              maxLength={500}
              disabled={submitting}
            />
          </div>
          {error && (
            <div role="alert" className="alert alert-error alert-soft rounded-box text-xs py-2.5">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="cancel" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting || !displayName.trim()}
            >
              {submitting ? 'Creating project…' : 'Create Project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
