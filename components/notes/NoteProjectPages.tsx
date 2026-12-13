import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ProjectPageEntry } from '@memolab/config';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createNoteProjectSubpage, saveNoteProjectOutline } from '../../services/apiDatabaseAdapter';
import type { Note, NoteSummary, NoteProjectOutline } from '../../types';

const selectClass = 'note-publish-input w-full min-w-0 rounded-lg border px-2 py-2';
type Entry = NoteProjectOutline['entries'][number];

export function projectBranchIds(entries: Pick<ProjectPageEntry, 'childId' | 'parentId'>[], id: string): Set<string> {
  const result = new Set([id]);
  for (const child of entries.filter(page => page.parentId === id)) {
    for (const key of projectBranchIds(entries, child.childId)) result.add(key);
  }
  return result;
}

function orderedPages(entries: Entry[], root: string, depth = 0): (Entry & { depth: number })[] {
  return entries.filter(entry => entry.parentId === root).flatMap(entry => [
    { ...entry, depth }, ...orderedPages(entries, entry.childId, depth + 1),
  ]);
}

export function OutlineImpact({ pages }: { pages: { childId: string; title: string }[] }) {
  if (!pages.length) return null;
  return <div className="note-publish-hint" role="status">
    <p>These published pages and their enabled downloads remain reachable by direct link until each page is unpublished.</p>
    <ul className="list-disc ps-5">{pages.map(page => <li key={page.childId}>{page.title}</li>)}</ul>
  </div>;
}

export function NoteProjectPages({ note, notes, outline, loadError, reload, onChange, onBusy, onOpenPage }: {
  note: Note; notes: NoteSummary[]; outline: NoteProjectOutline | null; loadError: string;
  reload: () => void; onChange: (outline: NoteProjectOutline) => void;
  onBusy: (busy: boolean) => void; onOpenPage: () => void;
}) {
  const [adding, setAdding] = useState<'create' | 'existing' | null>(null);
  const [title, setTitle] = useState('');
  const [newPage, setNewPage] = useState('');
  const [addParent, setAddParent] = useState(note.id);
  const [editing, setEditing] = useState<string | null>(null);
  const [parent, setParent] = useState(note.id);
  const [position, setPosition] = useState(0);
  const [visibility, setVisibility] = useState<ProjectPageEntry['visibility']>('show');
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState('');
  const entries = outline?.entries ?? [];
  const ordered = orderedPages(entries, note.id);
  const branch = editing ? projectBranchIds(entries, editing) : new Set<string>();
  const siblings = entries.filter(page => page.parentId === parent && page.childId !== editing);
  const selected = entries.find(page => page.childId === editing);
  const candidates = notes.filter(page => page.id !== note.id && page.portfolioKind !== 'project' && !page.projectRootId && !entries.some(entry => entry.childId === page.id));
  const candidate = candidates.find(page => page.id === newPage);
  const omitted = ordered.filter(page => !page.eligible);
  const visible = new Set<string>();
  for (const page of ordered) {
    if (page.eligible && page.visibility === 'show' && (page.parentId === note.id || visible.has(page.parentId))) visible.add(page.childId);
  }
  const losingNavigation = (outline?.active ?? []).filter(page => outline?.visibleIds?.includes(page.childId) && !visible.has(page.childId));

  async function update(change: () => Promise<NoteProjectOutline>) {
    onBusy(true);
    setError('');
    try {
      onChange(await change());
      setEditing(null);
      setAdding(null);
      setRemoving(false);
    } catch (failure: any) {
      setError(failure.message);
    } finally {
      onBusy(false);
    }
  }

  const save = (pages: ProjectPageEntry[]) => {
    if (!outline) return;
    void update(() => saveNoteProjectOutline(note.id, outline.revision, pages.map(({ childId, parentId, visibility }) => ({ childId, parentId, visibility }))));
  };

  function edit(page: Entry) {
    setAdding(null);
    setRemoving(false);
    setEditing(page.childId);
    setParent(page.parentId);
    setPosition(entries.filter(entry => entry.parentId === page.parentId).findIndex(entry => entry.childId === page.childId));
    setVisibility(page.visibility);
  }

  function applyMove(page: Entry) {
    const next = entries.filter(entry => entry.childId !== page.childId);
    const target = siblings[position];
    const insertion = target ? next.indexOf(target) : next.length;
    next.splice(insertion, 0, { ...page, parentId: parent, visibility });
    save(next);
  }

  const parentOptions = (exclude = new Set<string>()) => <>
    <option value={note.id}>Project landing page</option>
    {ordered.filter(page => !exclude.has(page.childId)).map(page =>
      <option key={page.childId} value={page.childId}>{'\u00a0'.repeat(Math.min(page.depth, 8) * 2)}{page.title}</option>
    )}
  </>;

  return <section className="note-publish-section" aria-label="Project pages">
    <div className="note-publish-section-heading"><h3>Project pages</h3>
      <p>Publish pages individually, then publish the project to release its outline.</p>
    </div>
    {(loadError || error) && <div className="flex flex-wrap items-center gap-2"><p role="alert">{loadError || error}</p>
      <Button size="sm" variant="outline" onClick={() => { setError(''); reload(); }}>Reload outline</Button>
    </div>}
    {!outline && !loadError && <p role="status">Loading project pages…</p>}
    {outline && <>
      {ordered.length > 0 && <ol className="grid gap-2">{ordered.map(page => <li key={page.childId} className="note-publish-outline-row" style={{ marginInlineStart: Math.min(page.depth, 5) * 10 }}>
        <div className="min-w-0 break-words">
          <Link to={`/notes/${encodeURIComponent(page.childId)}`} onClick={onOpenPage} className="underline underline-offset-2">{page.title}</Link>
          <p className="note-publish-hint">{page.status} · {page.visibility === 'link' ? 'Link only' : 'Show in project'}</p>
        </div>
        <Button size="sm" variant="outline" aria-label={`Move or reorder ${page.title}`} onClick={() => edit(page)}>Move or reorder</Button>
        {selected?.childId === page.childId && <div className="col-span-full grid gap-2">
          {removing ? <>
            <p>{branch.size > 1 ? 'Move this page’s children to its parent or detach the entire branch.' : 'Remove this page from the project outline?'}</p>
            <OutlineImpact pages={ordered.filter(item => branch.has(item.childId) && item.reachable)} />
            <div className="flex flex-wrap gap-2">
              {branch.size > 1 && <Button variant="outline" size="sm" onClick={() => save(entries.filter(item => item.childId !== page.childId).map(item => item.parentId === page.childId ? { ...item, parentId: page.parentId } : item))}>Move children and remove page</Button>}
              <Button variant="outline" size="sm" onClick={() => save(entries.filter(item => !branch.has(item.childId)))}>{branch.size > 1 ? 'Detach branch' : 'Remove page'}</Button>
              <Button variant="ghost" size="sm" onClick={() => setRemoving(false)}>Cancel</Button>
            </div>
          </> : <>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="min-w-0">Parent<select className={selectClass} value={parent} onChange={event => { setParent(event.target.value); setPosition(0); }}>{parentOptions(branch)}</select></label>
              <label className="min-w-0">Position<select className={selectClass} value={position} onChange={event => setPosition(Number(event.target.value))}>
                {siblings.map((sibling, index) => <option key={sibling.childId} value={index}>Before {sibling.title}</option>)}
                <option value={siblings.length}>Last</option>
              </select></label>
              <label className="min-w-0">Navigation<select className={selectClass} value={visibility} onChange={event => setVisibility(event.target.value as ProjectPageEntry['visibility'])}>
                <option value="show">Show in project</option><option value="link">Link only</option>
              </select></label>
            </div>
            {(visibility === 'link' || parent !== note.id && !visible.has(parent)) && <OutlineImpact pages={ordered.filter(item => branch.has(item.childId) && item.reachable)} />}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => applyMove(page)}>Save position and visibility</Button>
              <Button variant="outline" size="sm" onClick={() => setRemoving(true)}>Remove from project</Button>
              <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
            </div>
          </>}
        </div>}
      </li>)}</ol>}
      {omitted.length > 0 && <details>
        <summary>Omitted from this release ({omitted.length})</summary>
        <ul className="list-disc ps-5">{omitted.map(page => <li key={page.childId}>{page.title} · {page.status === 'Published' ? 'Waiting for its parent' : page.status}</li>)}</ul>
      </details>}
      <OutlineImpact pages={losingNavigation} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => { setAddParent(note.id); setAdding('create'); setEditing(null); }}>Create subpage</Button>
        <Button size="sm" variant="outline" onClick={() => { setAddParent(note.id); setNewPage(''); setAdding('existing'); setEditing(null); }}>Add existing page</Button>
      </div>
      {adding && <div className="grid gap-2">
        {adding === 'create'
          ? <label>Page title<Input autoFocus maxLength={500} value={title} onChange={event => setTitle(event.target.value)} /></label>
          : <label>Page<select autoFocus className={selectClass} value={newPage} onChange={event => setNewPage(event.target.value)}>
            <option value="">Choose a page</option>{candidates.map(page => <option key={page.id} value={page.id}>{page.title}</option>)}
          </select></label>}
        {candidate?.isPublished && !candidate.supporting && <p className="note-publish-hint">Publish this page as a supporting article to remove it from portfolio listings and include it in the next project release.</p>}
        <label>Parent<select className={selectClass} value={addParent} onChange={event => setAddParent(event.target.value)}>{parentOptions()}</select></label>
        <div className="flex gap-2">
          {adding === 'create' ? <Button size="sm" disabled={!title.trim()} onClick={() => void update(async () => {
            const result = await createNoteProjectSubpage(note.id, outline.revision, title, addParent);
            setTitle('');
            return result.outline;
          })}>Create page</Button> : <Button size="sm" disabled={!candidate} onClick={() => save([...entries, { childId: newPage, parentId: addParent, visibility: 'show' }])}>Add page</Button>}
          <Button size="sm" variant="ghost" onClick={() => setAdding(null)}>Cancel</Button>
        </div>
      </div>}
    </>}
  </section>;
}
