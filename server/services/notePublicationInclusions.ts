import { createHash } from 'node:crypto';
import { getNoteDocument, normalizeNoteLinks } from '@memolab/ui/note-document-data';
import { z } from 'zod';
import { getAll, getOne, query, transaction } from '../db/pg';
import { dashboardBlocks } from './noteArtifacts/dashboards';
import { noteStorageReferences } from './noteArtifacts/service';

export const linkedPublicationInput = z.object({
  expectedPublicationRevision: z.number().int().nonnegative(),
  pages: z.array(z.object({ id: z.string().min(1), updatedAt: z.string().min(1) })),
});

export type LinkedPublicationInput = z.infer<typeof linkedPublicationInput>;
export type LinkedPublicationScope = { parentId: string; revision: number };

export const linkedPublicationAssetRoute = '/notes/:parentId/linked/:revision/:noteId';
export function linkedPublicationAssetPath(scope: LinkedPublicationScope, childId: string) {
  return `/api/public/notes/${encodeURIComponent(scope.parentId)}/linked/${scope.revision}/${encodeURIComponent(childId)}`;
}

export const includedPageChanged = `EXISTS (
  SELECT 1 FROM note_publication_inclusions i LEFT JOIN notes linked ON linked.id=i.child_id
  WHERE i.parent_id=n.id AND i.revision=p.revision
    AND (linked.updated_at IS DISTINCT FROM i.source_updated_at OR linked.is_published)
)`;

export function directlyLinkedNotes(value: any, noteId: string): string[] {
  const doc = normalizeNoteLinks(getNoteDocument(typeof value === 'string' ? JSON.parse(value) : value));
  const ids = new Set<string>();
  const visit = (node: any) => {
    for (const mark of node?.marks || []) {
      const id = mark.attrs?.noteId;
      if (mark.type === 'noteLink' && typeof id === 'string' && id && id !== noteId) ids.add(id);
    }
    node?.content?.forEach(visit);
  };
  visit(doc);
  return [...ids];
}

export async function includedPageAssets(noteId: string, blocks: any) {
  const refs = noteStorageReferences(blocks).presentations;
  const dashboards = dashboardBlocks(blocks);
  const ids = [...new Set(refs.map(ref => ref.presentationId))];
  const rows = !ids.length || !await getOne("SELECT to_regclass('note_artifact_presentations') AS name").then(row => row?.name)
    ? []
    : await getAll(`SELECT p.id, p.version_id, p.options, f.original_name
      FROM note_artifact_presentations p JOIN note_artifact_versions v ON v.id=p.version_id
      JOIN note_artifacts a ON a.id=v.artifact_id JOIN storage_files f ON f.id=v.id
      WHERE a.note_id=$1 AND p.id=ANY($2::text[]) AND v.status='ready' AND f.state='ready' AND f.deleted_at IS NULL
      ORDER BY p.id`, [noteId, ids]);
  const files = rows.map(row => ({
    title: row.options.title || row.original_name,
    preview: row.options.preview !== false,
    download: row.options.download as 'none' | 'selected' | 'original',
  }));
  const fingerprint = createHash('sha256').update(JSON.stringify([rows, dashboards])).digest('hex');
  return { files, dashboardCount: dashboards.length, unavailable: ids.length - rows.length, fingerprint };
}

export async function readNotePublicationLinks(noteId: string) {
  return transaction(async () => {
    await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const note = await getOne(`SELECT n.blocks_json, n.user_id, COALESCE(p.revision, 0) AS revision
      FROM notes n LEFT JOIN note_publications p ON p.note_id=n.id WHERE n.id=$1`, [noteId]);
    if (!note) throw Object.assign(new Error('Memo not found.'), { status: 404 });
    const linkedIds = directlyLinkedNotes(note.blocks_json, noteId);
    const saved = await getAll(`SELECT child_id, source_updated_at, assets_fingerprint, snapshot_json->>'title' AS title
      FROM note_publication_inclusions WHERE parent_id=$1 AND revision=$2 ORDER BY child_id`, [noteId, note.revision]);
    const selected = new Map(saved.map(row => [row.child_id, row]));
    const children = linkedIds.length ? await getAll(`SELECT id, title, updated_at, blocks_json FROM notes
      WHERE id=ANY($1::text[]) AND NOT is_published AND user_id IS NOT DISTINCT FROM $2 ORDER BY array_position($1::text[], id)`, [linkedIds, note.user_id]) : [];
    const pages = await Promise.all(children.map(async child => {
      const prior = selected.get(child.id);
      const { fingerprint, ...assets } = await includedPageAssets(child.id, child.blocks_json);
      return {
        id: child.id, title: child.title, updatedAt: child.updated_at, included: !!prior,
        changed: !!prior && prior.source_updated_at !== child.updated_at,
        assetsChanged: !!prior && prior.assets_fingerprint !== fingerprint,
        ...assets,
      };
    }));
    const candidates = new Set(children.map(child => child.id));
    return { revision: note.revision, pages, removed: saved.filter(row => !candidates.has(row.child_id)).map(row => row.title) };
  });
}

export function findLinkedPublication(scope: LinkedPublicationScope, childId: string) {
  return getOne(`SELECT i.child_id AS note_id, i.snapshot_json, p.revision, p.published_at, p.updated_at
    FROM note_publication_inclusions i JOIN note_publications p ON p.note_id=i.parent_id AND p.revision=i.revision
    JOIN notes n ON n.id=p.note_id AND n.is_published
    WHERE i.parent_id=$1 AND i.revision=$2 AND i.child_id=$3`, [scope.parentId, scope.revision, childId]);
}
