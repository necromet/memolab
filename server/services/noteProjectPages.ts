import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getAll, getOne, query, transaction } from '../db/pg';
import type { ProjectNavigation, ProjectPageEntry } from '@memolab/config';

const error = (message: string, status = 409) => Object.assign(new Error(message), { status });
const pageId = z.string().min(1).max(160);
export const outlineInput = z.object({
  expectedRevision: z.number().int().nonnegative(),
  entries: z.array(z.object({
    childId: pageId, parentId: pageId, visibility: z.enum(['show', 'link']),
  })).max(250),
});
export const subpageInput = z.object({
  expectedRevision: z.number().int().nonnegative(),
  title: z.string().trim().min(1).max(500),
  parentId: pageId,
});

export function lockProjectPages() {
  return query("SELECT pg_advisory_xact_lock(hashtext('notes-project-pages'))");
}

const draftTree = `SELECT e.child_id AS "childId", e.parent_id AS "parentId", e.visibility, e.position,
  n.title, n.is_published AS "isPublished", p.snapshot_json->>'kind' AS "publishedKind",
  COALESCE(p.snapshot_json @> '{"supporting":true}', FALSE) AS "publishedSupporting",
  p.snapshot_json->>'canonicalPath' AS "canonicalPath"
  FROM note_project_pages e JOIN notes n ON n.id=e.child_id
  LEFT JOIN note_publications p ON p.note_id=n.id
  WHERE e.root_id=$1 AND e.stage=$2 ORDER BY e.position, e.child_id`;

type DraftRow = ProjectPageEntry & {
  position: number; title: string; isPublished: boolean; publishedKind: string | null;
  publishedSupporting: boolean; canonicalPath: string | null;
};

function groupChildren<T>(pages: T[], parentId: (page: T) => string) {
  const groups = new Map<string, T[]>();
  for (const page of pages) {
    const id = parentId(page);
    const group = groups.get(id);
    if (group) group.push(page);
    else groups.set(id, [page]);
  }
  return groups;
}

function eligiblePages(rootId: string, rows: DraftRow[]) {
  const children = groupChildren(rows, page => page.parentId);
  const visible: DraftRow[] = [];
  function visit(parentId: string) {
    for (const page of children.get(parentId) ?? []) {
      if (!page.isPublished || page.publishedKind !== 'article' || !page.publishedSupporting) continue;
      visible.push(page);
      visit(page.childId);
    }
  }
  visit(rootId);
  return visible;
}

export async function readProjectOutline(rootId: string) {
  return transaction(async () => {
    await lockProjectPages();
    const note = await getOne('SELECT id, portfolio_kind FROM notes WHERE id=$1', [rootId]);
    if (!note) throw error('Project page was removed.', 404);
    const outline = await getOne('SELECT * FROM note_project_outlines WHERE root_id=$1', [rootId]);
    const entries = await getAll<DraftRow>(draftTree, [rootId, 'draft']);
    const active = await getAll<DraftRow>(draftTree, [rootId, 'published']);
    const eligible = new Set(eligiblePages(rootId, entries).map(page => page.childId));
    const activeIds = new Set(active.map(page => page.childId));
    return {
      revision: outline?.draft_revision ?? 0,
      changed: outline?.draft_revision !== outline?.published_draft_revision || [...eligible].some(id => !activeIds.has(id)),
      entries: entries.map(page => ({
        childId: page.childId, parentId: page.parentId, visibility: page.visibility, title: page.title,
        status: !page.isPublished ? 'Draft' : !page.publishedSupporting ? 'Publish as supporting' : 'Published',
        eligible: eligible.has(page.childId),
        reachable: page.isPublished,
      })),
      active: active.map(page => ({ childId: page.childId, parentId: page.parentId, title: page.title, reachable: page.isPublished })),
      visibleIds: eligiblePages(rootId, active.filter(page => page.visibility === 'show')).map(page => page.childId),
    };
  });
}

/** Parent references use stable note IDs. Array order defines each parent's sibling order. */
function validateTree(rootId: string, entries: ProjectPageEntry[]) {
  const byId = new Map(entries.map(page => [page.childId, page]));
  if (byId.size !== entries.length || byId.has(rootId)) throw error('Each page can appear once and the project cannot be its own child.', 400);
  for (const page of entries) {
    const seen = new Set([page.childId]);
    let parentId = page.parentId;
    while (parentId !== rootId) {
      if (seen.has(parentId)) throw error('A page cannot be moved inside itself or its descendants.', 400);
      seen.add(parentId);
      const parent = byId.get(parentId);
      if (!parent) throw error('Every page must have a parent in this project.', 400);
      parentId = parent.parentId;
    }
  }
}

async function replacePages(rootId: string, stage: 'draft' | 'published', entries: ProjectPageEntry[]) {
  await query('DELETE FROM note_project_pages WHERE root_id=$1 AND stage=$2', [rootId, stage]);
  const positions = new Map<string, number>();
  const rows = entries.map(page => {
    const position = positions.get(page.parentId) ?? 0;
    positions.set(page.parentId, position + 1);
    return { ...page, position };
  });
  await query(`INSERT INTO note_project_pages(stage,root_id,child_id,parent_id,position,visibility)
    SELECT $2,$1,"childId","parentId",position,visibility FROM jsonb_to_recordset($3::jsonb)
      AS data("childId" text,"parentId" text,position integer,visibility text)`, [rootId, stage, JSON.stringify(rows)]);
}

async function assertProjectRevision(rootId: string, expectedRevision: number) {
  const root = await getOne(`SELECT n.portfolio_kind, COALESCE(o.draft_revision,0) AS revision
    FROM notes n LEFT JOIN note_project_outlines o ON o.root_id=n.id WHERE n.id=$1`, [rootId]);
  if (!root) throw error('Project page was removed.', 404);
  if (root.portfolio_kind !== 'project') throw error('Save this page as a Project before editing its outline.');
  if (root.revision !== expectedRevision) throw error('The project outline changed. Reload it before saving.');
}

async function saveOutline(rootId: string, entries: ProjectPageEntry[]) {
  if (entries.length > 250) throw error('A project outline can hold up to 250 pages.', 400);
  validateTree(rootId, entries);
  const root = await getOne<{ user_id: string | null }>('SELECT user_id FROM notes WHERE id=$1', [rootId]);
  if (!root) throw error('Project page was removed.', 404);
  const ids = entries.map(page => page.childId);
  const notes = await getAll(`SELECT n.id, n.user_id, n.portfolio_kind, n.is_published, p.snapshot_json->>'kind' AS published_kind
    FROM notes n LEFT JOIN note_publications p ON p.note_id=n.id WHERE n.id=ANY($1::text[])`, [ids]);
  if (notes.length !== ids.length || notes.some(note => note.user_id !== root.user_id)) {
    throw error('A page in the outline was removed.');
  }
  if (notes.some(note => note.portfolio_kind === 'project' || note.is_published && note.published_kind === 'project')) {
    throw error('A project cannot be added as a child page.', 400);
  }
  const owner = await getOne(`SELECT root_id FROM note_project_pages
    WHERE child_id=ANY($1::text[]) AND root_id<>$2 LIMIT 1`, [ids, rootId]);
  if (owner) throw error('Remove the page from its previous project and publish that change before moving it here.');
  await query(`INSERT INTO note_project_outlines(root_id,draft_revision) VALUES($1,1)
    ON CONFLICT(root_id) DO UPDATE SET draft_revision=note_project_outlines.draft_revision+1`, [rootId]);
  await replacePages(rootId, 'draft', entries);
  return readProjectOutline(rootId);
}

export async function saveProjectOutline(rootId: string, input: z.infer<typeof outlineInput>) {
  return transaction(async () => {
    await lockProjectPages();
    await assertProjectRevision(rootId, input.expectedRevision);
    return saveOutline(rootId, input.entries);
  });
}

export async function createProjectSubpage(rootId: string, input: z.infer<typeof subpageInput>) {
  return transaction(async () => {
    await lockProjectPages();
    await assertProjectRevision(rootId, input.expectedRevision);
    const root = await getOne<{ user_id: string | null }>('SELECT user_id FROM notes WHERE id=$1', [rootId]);
    if (!root) throw error('Project page was removed.', 404);
    const entries = await getAll<DraftRow>(draftTree, [rootId, 'draft']);
    const id = randomBytes(8).toString('hex');
    await query(`INSERT INTO notes(id,title,sort_order,portfolio_metadata,user_id)
      SELECT $1,$2,COALESCE(MAX(sort_order),-1)+1,'{"supporting":true}'::jsonb,$3 FROM notes WHERE parent_id IS NULL AND user_id IS NOT DISTINCT FROM $3`, [id, input.title, root.user_id]);
    return { childId: id, outline: await saveOutline(rootId, [...entries, { childId: id, parentId: input.parentId, visibility: 'show' }]) };
  });
}

export async function checkProjectPlacement(noteId: string, kind: string, supporting?: boolean, publishing = false) {
  if (kind === 'project' && await getOne('SELECT 1 FROM note_project_pages WHERE child_id=$1 LIMIT 1', [noteId])) {
    throw error('Remove this page from its project and publish the outline before changing its placement to Project.');
  }
  if (kind !== 'project' && await getOne('SELECT 1 FROM note_project_pages WHERE root_id=$1 LIMIT 1', [noteId])) {
    throw error('Remove the project pages and publish the outline before changing this project’s placement.');
  }
  if (publishing && !supporting && await getOne("SELECT 1 FROM note_project_pages WHERE stage='published' AND child_id=$1", [noteId])) {
    throw error('Pages in a published project must be supporting articles. Publish their removal from the project before listing them.');
  }
}

export async function activateProjectOutline(rootId: string, expectedRevision?: number) {
  if (expectedRevision !== undefined) await assertProjectRevision(rootId, expectedRevision);
  const outline = await getOne('SELECT draft_revision FROM note_project_outlines WHERE root_id=$1', [rootId]);
  if (!outline) return;
  const draft = await getAll<DraftRow>(draftTree, [rootId, 'draft']);
  validateTree(rootId, draft);
  await replacePages(rootId, 'published', eligiblePages(rootId, draft));
  await query('UPDATE note_project_outlines SET published_draft_revision=draft_revision WHERE root_id=$1', [rootId]);
}

export async function releaseProjectOutline(rootId: string, expectedRevision?: number) {
  if (expectedRevision !== undefined) await assertProjectRevision(rootId, expectedRevision);
  await query("DELETE FROM note_project_pages WHERE root_id=$1 AND stage='published'", [rootId]);
}

export async function deleteNoteWithProjectPages(noteId: string) {
  return transaction(async () => {
    await lockProjectPages();
    const descendants = `WITH RECURSIVE deleting(id) AS (
      SELECT id FROM notes WHERE id=$1 UNION SELECT n.id FROM notes n JOIN deleting d ON n.parent_id=d.id
    )`;
    if (await getOne(`${descendants}
      SELECT 1 FROM note_project_pages WHERE parent_id IN (SELECT id FROM deleting) LIMIT 1`, [noteId])) {
      throw error('Move the child pages or detach their branch in Project pages, then publish the updated outline before deleting.');
    }
    await query(`${descendants}
      UPDATE note_project_outlines SET draft_revision=draft_revision+1 WHERE root_id IN (
        SELECT root_id FROM note_project_pages WHERE stage='draft' AND child_id IN (SELECT id FROM deleting)
      )`, [noteId]);
    return (await query('DELETE FROM notes WHERE id=$1', [noteId])).rowCount;
  });
}

export const projectOutlineChanged = `EXISTS (
  SELECT 1 FROM note_project_outlines o WHERE o.root_id=n.id AND (
    o.draft_revision<>o.published_draft_revision OR EXISTS (
      WITH RECURSIVE eligible(child_id) AS (
        SELECT n.id
        UNION ALL
        SELECT e.child_id FROM eligible tree
        JOIN note_project_pages e ON e.root_id=o.root_id AND e.stage='draft' AND e.parent_id=tree.child_id
        JOIN notes child ON child.id=e.child_id AND child.is_published
        JOIN note_publications cp ON cp.note_id=child.id AND cp.snapshot_json @> '{"kind":"article","supporting":true}'
      )
      SELECT 1 FROM eligible WHERE child_id<>n.id AND NOT EXISTS (
        SELECT 1 FROM note_project_pages current WHERE current.stage='published' AND current.root_id=o.root_id
          AND current.child_id=eligible.child_id
      )
    )
  )
)`;

export async function publicProjectNavigation(noteId: string): Promise<ProjectNavigation | undefined> {
  const rows = await getAll(`WITH root AS (
    SELECT COALESCE((SELECT root_id FROM note_project_pages WHERE stage='published' AND child_id=$1),$1) AS id
  )
  SELECT root.id, NULL::text AS parent_id, 'show' AS visibility, -1 AS position,
    COALESCE(NULLIF(p.snapshot_json->>'projectName',''),p.snapshot_json->>'title') AS title,
    p.snapshot_json->>'canonicalPath' AS path
  FROM root JOIN notes n ON n.id=root.id AND n.is_published
  JOIN note_publications p ON p.note_id=n.id AND p.snapshot_json->>'kind'='project'
  UNION ALL
  SELECT e.child_id, e.parent_id, e.visibility, e.position, p.snapshot_json->>'title', p.snapshot_json->>'canonicalPath'
  FROM root JOIN note_project_pages e ON e.root_id=root.id AND e.stage='published'
  JOIN notes n ON n.id=e.child_id AND n.is_published
  JOIN note_publications p ON p.note_id=n.id AND p.snapshot_json @> '{"kind":"article","supporting":true}'
  ORDER BY position,id`, [noteId]);
  const [root, ...pages] = rows;
  if (!root?.path || root.parent_id !== null) return;
  const link = (row: any) => ({ id: row.id, title: row.title, canonicalPath: row.path });
  const byParent = groupChildren(pages, page => page.parent_id);
  let breadcrumbs: ProjectNavigation['breadcrumbs'] = noteId === root.id ? [link(root)] : [];
  function visit(parentId: string, ancestors: typeof breadcrumbs): ProjectNavigation['nodes'] {
    return (byParent.get(parentId) ?? []).flatMap(page => {
      if (page.visibility !== 'show' || !page.path) return [];
      const path = [...ancestors, link(page)];
      if (page.id === noteId) breadcrumbs = path;
      return [{ ...link(page), children: visit(page.id, path) }];
    });
  }
  const nodes = visit(root.id, [link(root)]);
  if (!breadcrumbs.length) return { root: link(root), nodes: [], currentId: noteId, breadcrumbs: [] };
  if (nodes.length) return { root: link(root), nodes, currentId: noteId, breadcrumbs };
}
