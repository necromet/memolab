import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { parsePortfolioDraft, PORTFOLIO_DRAFT_MAX_BYTES, type PortfolioDraft } from '../../lib/notes/portfolioDraft';

type Props = {
  onClose: () => void;
  onRestoreFocus: () => void;
  onImport: (draft: PortfolioDraft) => Promise<void>;
};

export function NotePortfolioImportDialog({ onClose, onRestoreFocus, onImport }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const attempt = useRef(0);
  const submitting = useRef(false);
  const [draft, setDraft] = useState<PortfolioDraft | null>(null);
  const [filename, setFilename] = useState('');
  const [status, setStatus] = useState<'idle' | 'reading' | 'saving'>('idle');
  const [error, setError] = useState('');

  async function readDraft(file: File) {
    const current = ++attempt.current;
    setDraft(null);
    setFilename(file.name);
    setError('');
    setStatus('reading');
    try {
      if (file.size > PORTFOLIO_DRAFT_MAX_BYTES) throw new Error('Choose a portfolio draft under 512 KB.');
      const source = await file.text();
      if (current !== attempt.current) return;
      let value: unknown;
      try { value = JSON.parse(source.replace(/^\uFEFF/, '')); }
      catch { throw new Error('Choose a valid .noteslab.json file.'); }
      setDraft(parsePortfolioDraft(value));
    } catch (cause) {
      if (current === attempt.current) setError((cause as Error).message);
    } finally {
      if (current === attempt.current) setStatus('idle');
    }
  }

  function close() {
    if (submitting.current) return;
    ++attempt.current;
    onClose();
  }

  async function submit() {
    if (!draft || submitting.current) return;
    submitting.current = true;
    setError('');
    setStatus('saving');
    try {
      await onImport(draft);
      onClose();
    } catch (cause) {
      setError((cause as Error).message || 'Could not create the draft. Try again.');
      setStatus('idle');
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent
        hideCloseButton
        className="w-[calc(100%-1.5rem)] max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-lg"
        onCloseAutoFocus={event => { event.preventDefault(); onRestoreFocus(); }}
        onEscapeKeyDown={event => { if (submitting.current) event.preventDefault(); }}
        onPointerDownOutside={event => { if (submitting.current) event.preventDefault(); }}
      >
        <DialogHeader>
          <DialogTitle>Import portfolio draft</DialogTitle>
          <DialogDescription>Choose a Memo portfolio bundle (.noteslab.json) to create a private page with its article and portfolio settings.</DialogDescription>
        </DialogHeader>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          aria-label="Portfolio draft file"
          hidden
          disabled={status === 'saving'}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void readDraft(file);
          }}
        />
        <div className="flex flex-col items-start gap-2">
          <Button type="button" variant="outline" className="min-h-11" disabled={status === 'saving'} onClick={() => fileInput.current?.click()}>
            <Upload size={16} aria-hidden="true" />{filename ? 'Choose another file' : 'Choose file'}
          </Button>
          {filename && <p className="max-w-full text-sm text-muted-foreground [overflow-wrap:anywhere]" role="status">
            {status === 'reading' ? `Reading ${filename}…` : filename}
          </p>}
        </div>
        {draft && <dl className="grid gap-3 rounded-lg border bg-muted/40 p-4 text-sm [overflow-wrap:anywhere]">
          <div><dt className="text-muted-foreground">Page title</dt><dd className="font-medium">{draft.title}</dd></div>
          <div><dt className="text-muted-foreground">Summary</dt><dd>{draft.portfolio.summary}</dd></div>
          <div><dt className="text-muted-foreground">Proposed URL</dt><dd className="font-mono text-xs">/projects/{draft.portfolio.slug}</dd></div>
          {!!draft.assets?.length && <div><dt className="text-muted-foreground">Local images</dt><dd>Upload {draft.assets.length === 1 ? '1 image' : `${draft.assets.length} images`} after creating the draft. See the import guide for placement.</dd></div>}
        </dl>}
        {error && <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">{error}</p>}
        <DialogFooter className="gap-2 sm:space-x-0">
          <Button type="button" variant="outline" className="min-h-11" disabled={status === 'saving'} onClick={close}>Cancel</Button>
          <Button type="button" className="min-h-11" disabled={!draft || status !== 'idle'} aria-busy={status === 'saving'} onClick={submit}>
            {status === 'saving' ? 'Creating draft…' : 'Create draft'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
