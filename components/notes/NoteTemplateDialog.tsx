import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const REPRO_NOTE = 'Add environment files, sample data, an external notebook link, and steps to run.';

const templates: ReadonlyArray<{
  name: string;
  headings: readonly string[];
  secondToLastText?: string;
  lastText?: string;
}> = [
  {
    name: 'Project case study',
    headings: ['Overview', 'Problem', 'Approach', 'Architecture', 'Implementation', 'Demo', 'Results', 'Lessons'],
  },
  {
    name: 'Analytics and dashboards',
    headings: ['Question', 'Data and methods', 'Findings', 'Dashboard', 'Reproducibility'],
    secondToLastText: 'Insert a dashboard or its saved screenshot here.',
    lastText: REPRO_NOTE,
  },
  {
    name: 'SQL analysis',
    headings: ['Question', 'Source data', 'Queries', 'Results', 'Reproducibility'],
    secondToLastText: 'Insert saved query results here.',
    lastText: REPRO_NOTE,
  },
  {
    name: 'Python analysis',
    headings: ['Question', 'Source data', 'Notebook and methods', 'Results', 'Reproducibility'],
    secondToLastText: 'Insert selected notebook results here.',
    lastText: REPRO_NOTE,
  },
  {
    name: 'Data pipeline',
    headings: ['Overview', 'Inputs', 'Pipeline stages', 'Validation and examples', 'Reproducibility'],
    secondToLastText: 'Attach sample input, output, or a pipeline diagram here.',
    lastText: REPRO_NOTE,
  },
];

export function NoteTemplateDialog({ onClose, onInsert }: { onClose: () => void; onInsert: (nodes: any[]) => void }) {
  return <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent onCloseAutoFocus={event => event.preventDefault()}>
      <DialogHeader>
        <DialogTitle>Page & project templates</DialogTitle>
        <DialogDescription>Start with editable headings and structured sections for case studies or data projects.</DialogDescription>
      </DialogHeader>
      {templates.map(({ name, headings, secondToLastText, lastText }) => (
        <Button
          type="button"
          key={name}
          variant="outline"
          onClick={() => onInsert(headings.flatMap((heading, index) => {
            const text = index === headings.length - 2
              ? secondToLastText
              : index === headings.length - 1
                ? lastText
                : undefined;
            return [
              { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: heading }] },
              text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' },
            ];
          }))}
        >
          {name}
        </Button>
      ))}
    </DialogContent>
  </Dialog>;
}
