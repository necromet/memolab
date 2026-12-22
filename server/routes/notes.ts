import { validateNoteLayouts } from '../../lib/notes/noteLayouts';
import { validateNoteTabs } from '../../lib/notes/noteTabs';
import { noteReviewSchema } from '../../lib/native-agent/noteReviewSchema';
import noteArtifacts from './noteArtifacts';
import noteDataViews from './noteDataViews';
import { noteStorageReferences, validateArtifactReferences } from '../services/noteArtifacts/service';
import express, { Router, Request, Response } from 'express';
import { getAll, getOne, query, run, runReturning, transaction } from '../db/pg';
import { getNoteDocument } from '@memolab/ui/note-document-data';
import { isPortfolioReadingFont } from '@memolab/config';
import { randomBytes } from 'crypto';
import { guardedResourceSave } from '../db/guardedResourceSave';
import { serveNoteImage } from './noteImages';
import { NOTE_PUBLICATION_SELECT, noteFingerprint, notePortfolioMetadata, validatePortfolioFields, writeNotePublication, setNotePublication } from '../services/notePublications';
import { linkedPublicationInput, readNotePublicationLinks } from '../services/notePublicationInclusions';
import { storeNoteImage, noteImageResult, uploadedImageFilename } from '../services/noteImageAssets';
import { NOTE_IMAGE_FILENAME_HEADER } from '../../lib/native-agent/noteImagePaths';
import { parsePortfolioDraft } from '../../lib/notes/portfolioDraft';
import { attachBlockIds } from '../../lib/notes/noteMarkdown';
import { checkProjectPlacement, createProjectSubpage, deleteNoteWithProjectPages, lockProjectPages, outlineInput, readProjectOutline, releaseProjectOutline, saveProjectOutline, subpageInput } from '../services/noteProjectPages';
import { isAdminSession, requireAdmin, sessionUserId } from '../middleware/auth';
import { memberLimits } from '../lib/securityConfig';
import { storageConfig } from '../services/storage/config';

const router = Router();

function requireUserId(req: Request): string {
  const id = sessionUserId(req);
  if (!id) throw Object.assign(new Error('Authentication required'), { status: 401 });
  return id;
}

async function assertNoteOwned(noteId: string, userId: string): Promise<void> {
  const row = await getOne<{ id: string }>('SELECT id FROM notes WHERE id = $1 AND user_id = $2', [noteId, userId]);
  if (!row) throw Object.assign(new Error('Note not found'), { status: 404 });
}

async function assertOptionalParentOwned(parentId: string | null | undefined, userId: string): Promise<void> {
  if (!parentId) return;
  const row = await getOne<{ id: string }>('SELECT id FROM notes WHERE id = $1 AND user_id = $2', [parentId, userId]);
  if (!row) throw Object.assign(new Error('Parent note not found'), { status: 404 });
}

function safeJsonParse(str: string, fallback: any): any {
  try { return JSON.parse(str); } catch { return fallback; }
}

function rowToNote(row: any) {
  return {
    id: row.id,
    title: row.title,
    icon: row.icon || 'FileText',
    iconColor: row.icon_color || null,
    coverUrl: row.cover_url || undefined,
    parentId: row.parent_id || null,
    sortOrder: row.sort_order,
    blocks: safeJsonParse(row.blocks_json, []),
    isFavorite: row.is_favorite,
    isPublished: Boolean(row.is_published),
    slug: row.slug || null,
    summary: row.summary || null,
    publishedAt: row.published_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    portfolioKind: row.portfolio_kind || 'article',
    portfolioProjectKey: row.portfolio_project_key || null,
    portfolioMetadata: notePortfolioMetadata(row.portfolio_metadata),
    publishedSlug: row.published_slug || null,
    hasUnpublishedChanges: Boolean(row.is_published && (row.outline_changed || row.included_page_changed || row.published_fingerprint !== noteFingerprint(row))),
    projectRootId: row.project_root_id ?? null,
    children: [] as any[],
  };
}

function buildTree<T extends { id: string; sortOrder: number; children: T[] }>(rows: any[], toNote: (row: any) => T): T[] {
  const map = new Map<string, T>();
  const roots: T[] = [];

  for (const row of rows) {
    const note = toNote(row);
    map.set(note.id, note);
  }

  for (const row of rows) {
    const note = map.get(row.id)!;
    if (row.parent_id && map.has(row.parent_id)) {
      map.get(row.parent_id)!.children.push(note);
    } else {
      roots.push(note);
    }
  }

  const sortChildren = (nodes: T[]) => {
    nodes.sort((a, b) => a.sortOrder - b.sortOrder);
    for (const n of nodes) sortChildren(n.children);
  };
  sortChildren(roots);

  return roots;
}

router.get('/', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const rows = await getAll(`${NOTE_PUBLICATION_SELECT} WHERE n.user_id = $1 ORDER BY n.sort_order ASC`, [userId]);
    const tree = buildTree(rows, rowToNote);
    res.json({ notes: tree });
  } catch (error: any) {
    console.error('[notes GET] Error:', error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.get('/summary', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const rows = await getAll(`
      SELECT n.id, n.title, n.icon, n.icon_color, n.parent_id, n.sort_order,
        n.is_favorite, n.is_published, n.portfolio_kind, n.portfolio_metadata->'supporting' AS supporting,
        n.portfolio_metadata->>'category' AS category,
        n.portfolio_metadata->'tags' AS tags,
        n.portfolio_metadata->'technologies' AS technologies,
        n.portfolio_metadata->'languages' AS languages,
        (SELECT root_id FROM note_project_pages WHERE child_id = n.id ORDER BY stage LIMIT 1) AS project_root_id
      FROM notes n WHERE n.user_id = $1 ORDER BY n.sort_order ASC
    `, [userId]);
    const collectTags = (row: any): string[] => {
      const lists = [row.tags, row.technologies, row.languages];
      const out: string[] = [];
      for (const list of lists) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (typeof item === 'string' && item.trim()) out.push(item.trim());
        }
      }
      return [...new Set(out)];
    };
    res.json({ notes: buildTree(rows, row => ({
      id: row.id,
      title: row.title,
      icon: row.icon || 'FileText',
      iconColor: row.icon_color || null,
      parentId: row.parent_id || null,
      sortOrder: row.sort_order,
      isFavorite: row.is_favorite,
      isPublished: Boolean(row.is_published),
      portfolioKind: row.portfolio_kind || 'article',
      projectRootId: row.project_root_id ?? null,
      supporting: Boolean(row.supporting),
      category: typeof row.category === 'string' && row.category ? row.category : null,
      tags: collectTags(row),
      children: [],
    })) });
  } catch (error: any) {
    console.error('[notes/summary GET] Error:', error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.get('/flat', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const rows = await getAll(`${NOTE_PUBLICATION_SELECT} WHERE n.user_id = $1 ORDER BY n.sort_order ASC`, [userId]);
    const notes = rows.map(rowToNote);
    res.json({ notes });
  } catch (error: any) {
    console.error('[notes/flat GET] Error:', error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.get('/quota', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const admin = isAdminSession(req);
    const limits = memberLimits();
    const sConfig = storageConfig();
    const counts = await getOne<{ note_count: string; image_bytes: string }>(
      `SELECT
        (SELECT COUNT(*)::text FROM notes WHERE user_id = $1) AS note_count,
        (SELECT COALESCE(SUM(octet_length(i.image_data)), 0)::text
         FROM note_image_assets i JOIN notes n ON n.id = i.note_id
         WHERE n.user_id = $1) AS image_bytes`,
      [userId],
    );
    let storageUsedBytes = 0;
    let storageReservedBytes = 0;
    if (sConfig.enabled) {
      const storageTable = await getOne<{ name: string | null }>("SELECT to_regclass('storage_files') AS name");
      if (storageTable?.name) {
        const usageRow = await getOne<{ used_bytes: string; reserved_bytes: string }>(
          `SELECT
            (SELECT COALESCE(SUM(o.size), 0)::text
             FROM storage_objects o JOIN storage_files f ON f.id = o.file_id
             WHERE f.uploaded_by_user_id = $1 AND f.deleted_at IS NULL AND o.state = 'stored') AS used_bytes,
            (SELECT COALESCE(SUM(u.reservation), 0)::text
             FROM storage_uploads u JOIN storage_files f ON f.id = u.file_id
             WHERE f.uploaded_by_user_id = $1 AND u.reservation > 0) AS reserved_bytes`,
          [userId],
        );
        storageUsedBytes = Number(usageRow?.used_bytes || 0);
        storageReservedBytes = Number(usageRow?.reserved_bytes || 0);
      }
    }
    res.set('Cache-Control', 'no-store').json({
      role: admin ? 'admin' : 'member',
      notes: {
        used: Number(counts?.note_count || 0),
        limit: admin ? null : limits.maxNotesPerUser,
      },
      images: {
        usedBytes: Number(counts?.image_bytes || 0),
        limitBytes: admin ? null : limits.maxImageBytesPerUser,
      },
      storage: {
        enabled: sConfig.enabled,
        usedBytes: storageUsedBytes,
        reservedBytes: storageReservedBytes,
        quotaBytes: admin ? sConfig.quota : sConfig.userQuotaBytes,
        maxUploadBytes: admin ? sConfig.maxUploadBytes : sConfig.userMaxUploadBytes,
      },
    });
  } catch (error: any) {
    res.status(error.status || 500).json({ error: error.message || 'Could not load quota information' });
  }
});

if (process.env.DATA_PROJECTS_ENABLED === 'true') {
  router.use(requireAdmin, noteDataViews);
}
router.use(noteArtifacts);

router.get('/:noteId/images/:imageId', async (req, res, next) => {
  try {
    await assertNoteOwned(String(req.params.noteId), requireUserId(req));
    next();
  } catch (error: any) { res.status(error.status || 500).json({ error: error.message }); }
}, serveNoteImage());
router.get('/:noteId/images/:imageId/download', async (req, res, next) => {
  try {
    await assertNoteOwned(String(req.params.noteId), requireUserId(req));
    next();
  } catch (error: any) { res.status(error.status || 500).json({ error: error.message }); }
}, serveNoteImage(false, true));

router.post('/:noteId/images', express.raw({ inflate: false, type: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], limit: '5mb' }), async (req, res) => {
  try {
    const userId = requireUserId(req);
    const noteId = String(req.params.noteId);
    await assertNoteOwned(noteId, userId);
    if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Upload a PNG, JPEG, WebP or GIF image' });
    if (!isAdminSession(req)) {
      const { maxImageBytesPerUser } = memberLimits();
      if (maxImageBytesPerUser === 0) {
        return res.status(403).json({ error: 'Image uploads are disabled for member accounts. Insert an HTTPS image URL instead.' });
      }
      const usage = await getOne<{ total: string }>(
        `SELECT COALESCE(SUM(octet_length(i.image_data)), 0)::text AS total
         FROM note_image_assets i JOIN notes n ON n.id = i.note_id
         WHERE n.user_id = $1`,
        [userId],
      );
      if (Number(usage?.total || 0) + req.body.length > maxImageBytesPerUser) {
        return res.status(409).json({
          error: `Image upload exceeds your ${(maxImageBytesPerUser / (1024 * 1024)).toFixed(0)} MiB personal image quota. Delete unused images or use an HTTPS image URL.`,
        });
      }
    }
    const asset = await storeNoteImage({ id: `image_${randomBytes(20).toString('hex')}`, noteId, bytes: req.body, mimeType: req.get('Content-Type')!.split(';')[0], filename: uploadedImageFilename(req.get(NOTE_IMAGE_FILENAME_HEADER)) });
    res.status(201).json(noteImageResult(asset));
  } catch (error: any) { res.status(error.status || 400).json({ error: error.message }); }
});

for (const action of ['publish', 'unpublish']) router.post(`/:id/${action}`, async (req, res) => {
  try {
    const userId = requireUserId(req);
    await assertNoteOwned(String(req.params.id), userId);
    const selection = linkedPublicationInput.optional().safeParse(action === 'publish' ? req.body.linkedPages : undefined);
    if (!selection.success) return res.status(400).json({ error: 'Review the linked drafts before publishing.' });
    const row = await setNotePublication(String(req.params.id), req.body.expectedUpdatedAt, action === 'publish', req.body.expectedOutlineRevision, selection.data);
    res.json({ note: rowToNote(row) });
  } catch (error: any) { res.status(error.code === '23505' ? 409 : error.status || 500).json({ error: error.code === '23505' ? 'This slug or project is already linked to another note.' : error.message }); }
});

router.get('/:id/linked-publication', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const userId = requireUserId(req);
    await assertNoteOwned(String(req.params.id), userId);
    res.json(await readNotePublicationLinks(String(req.params.id)));
  }
  catch (error: any) { res.status(error.status || 500).json({ error: error.status === 404 ? error.message : 'Could not load linked drafts.' }); }
});

router.get('/:id/project-pages', async (req, res) => {
  try {
    await assertNoteOwned(String(req.params.id), requireUserId(req));
    res.json(await readProjectOutline(String(req.params.id)));
  }
  catch (error: any) { res.status(error.status || 500).json({ error: error.message }); }
});
router.put('/:id/project-pages', async (req, res) => {
  const input = outlineInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Send a valid outline and its saved revision, with at most 250 pages.' });
  try {
    await assertNoteOwned(String(req.params.id), requireUserId(req));
    res.json(await saveProjectOutline(String(req.params.id), input.data));
  }
  catch (error: any) { res.status(error.status || 500).json({ error: error.message }); }
});
router.post('/:id/project-pages', async (req, res) => {
  const input = subpageInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter a title and choose a parent page.' });
  try {
    const userId = requireUserId(req);
    await assertNoteOwned(String(req.params.id), userId);
    if (!isAdminSession(req)) {
      const { maxNotesPerUser } = memberLimits();
      const existingCount = await getOne<{ count: string }>('SELECT COUNT(*)::text AS count FROM notes WHERE user_id = $1', [userId]);
      if (maxNotesPerUser > 0 && Number(existingCount?.count || 0) >= maxNotesPerUser) {
        return res.status(409).json({ error: `You have reached the maximum of ${maxNotesPerUser} memos per account.` });
      }
    }
    res.status(201).json(await createProjectSubpage(String(req.params.id), input.data));
  }
  catch (error: any) { res.status(error.status || 500).json({ error: error.message }); }
});

router.get('/:id', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const row = await getOne(`${NOTE_PUBLICATION_SELECT} WHERE n.id = $1 AND n.user_id = $2`, [req.params.id, userId]);
    if (!row) {
      res.status(404).json({ error: 'Note not found' });
      return;
    }
    res.json({ note: rowToNote(row) });
  } catch (error: any) {
    console.error('[notes/:id GET] Error:', error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
});

function validateTabWrite<T>(blocks: T): T {
  try {
    const hasTabs = validateNoteTabs(blocks);
    const hasLayouts = validateNoteLayouts(blocks);
    if (!hasTabs && !hasLayouts) return blocks;
    noteReviewSchema.nodeFromJSON(blocks).check();
    const identified = attachBlockIds(blocks as Parameters<typeof attachBlockIds>[0]);
    if (hasTabs) validateNoteTabs(identified, true);
    if (hasLayouts) validateNoteLayouts(identified, true);
    return identified as T;
  } catch (error) {
    throw Object.assign(new Error(error instanceof Error ? error.message : 'Invalid memo structure.'), { status: 400 });
  }
}

router.post('/', async (req: Request, res: Response) => {
  const importingPortfolio = Object.hasOwn(req.body ?? {}, 'portfolioDraft');
  try {
    const userId = requireUserId(req);
    const enforceNoteCap = async () => {
      if (isAdminSession(req)) return;
      const { maxNotesPerUser } = memberLimits();
      if (maxNotesPerUser <= 0) return;
      const existingCount = await getOne<{ count: string }>('SELECT COUNT(*)::text AS count FROM notes WHERE user_id = $1', [userId]);
      if (Number(existingCount?.count || 0) >= maxNotesPerUser) {
        throw Object.assign(new Error(`You have reached the maximum of ${maxNotesPerUser} memos per account.`), { status: 409 });
      }
    };

    if (importingPortfolio) {
      let draft;
      try {
        if (Object.keys(req.body).length !== 1) throw new Error('Send the portfolio draft by itself.');
        draft = parsePortfolioDraft(req.body.portfolioDraft);
      } catch (error: any) {
        return res.status(400).json({ error: error.message });
      }
      await enforceNoteCap();
      const { slug, summary, coverUrl, metadata } = draft.portfolio;
      const row = await runReturning(`INSERT INTO notes
        (id, title, blocks_json, sort_order, portfolio_kind, slug, summary, cover_url, portfolio_metadata, user_id)
        SELECT $1, $2, $3, COALESCE(MAX(sort_order), -1) + 1, 'project', $4, $5, $6, $7::jsonb, $8
        FROM notes WHERE parent_id IS NULL AND user_id = $8 RETURNING *`,
      [randomBytes(8).toString('hex'), draft.title, JSON.stringify(attachBlockIds(draft.document)),
        slug, summary, coverUrl ?? null, JSON.stringify(metadata), userId]);
      return res.status(201).json({ note: rowToNote(row) });
    }
    const { title, icon, parentId } = req.body;
    const blocks = validateTabWrite(req.body.blocks);
    if (blocks !== undefined) {
      const { presentations, sources } = noteStorageReferences(blocks);
      if (presentations.length || sources.length) throw Object.assign(new Error('Create the note before adding note-owned artifacts.'), { status: 400 });
    }
    const parent = parentId || null;
    await assertOptionalParentOwned(parent, userId);
    const create = async () => {
      await enforceNoteCap();
      const id = randomBytes(8).toString('hex');
      const blocksJson = JSON.stringify(blocks || [{ id: randomBytes(4).toString('hex'), type: 'paragraph', content: '' }]);
      const row = await runReturning(`INSERT INTO notes (id, title, icon, parent_id, sort_order, blocks_json, user_id)
        SELECT $1, $2, $3, $4, COALESCE(MAX(sort_order), -1) + 1, $5, $6
        FROM notes WHERE parent_id IS NOT DISTINCT FROM $4::text AND user_id = $6 RETURNING *`,
      [id, title || 'Untitled', icon || 'FileText', parent, blocksJson, userId]);
      return { note: rowToNote(row) };
    };
    if (req.body.reuseRecentBlank !== true || title !== undefined || icon !== undefined || blocks !== undefined) {
      res.json(await create());
      return;
    }

    const result = await transaction(async () => {
      await query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`notes:new-page:${userId}:${parent ?? ''}`]);
      const latest = await getOne(`SELECT *, updated_at = created_at AS untouched FROM notes
        WHERE user_id = $2 AND parent_id IS NOT DISTINCT FROM $1::text AND created_at >= clock_timestamp() - INTERVAL '5 minutes'
        ORDER BY created_at DESC, sort_order DESC, id DESC LIMIT 1 FOR UPDATE`, [parent, userId]);
      if (latest?.untouched && latest.title === 'Untitled' && latest.icon === 'FileText' && !latest.is_published) {
        const blocks = safeJsonParse(latest.blocks_json, null);
        if ((Array.isArray(blocks) || (blocks?.type === 'doc' && Array.isArray(blocks.content))) &&
            getNoteDocument(blocks).content.every(block => block.type === 'paragraph' && !block.content?.length)) {
          return { note: rowToNote(latest), reused: true };
        }
      }
      return create();
    });
    res.json(result);
  } catch (error: any) {
    if (importingPortfolio && error.code === '23505' && ['idx_notes_slug_unique', 'idx_notes_user_slug_unique'].includes(error.constraint)) {
      return res.status(409).json({ error: 'A Memo page already uses this slug. Open that page or use a different slug in the bundle.' });
    }
    console.error('[notes POST] Error:', error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.put('/:id', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    await assertNoteOwned(String(req.params.id), userId);
    if (req.body.parentId !== undefined) {
      await assertOptionalParentOwned(req.body.parentId, userId);
    }
    if (req.body.isPublished !== undefined && typeof req.body.isPublished !== 'boolean') return res.status(400).json({ error: 'Publishing state must be true or false' });
    if (req.body.iconColor !== undefined && req.body.iconColor !== null && (typeof req.body.iconColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(req.body.iconColor))) {
      res.status(400).json({ error: 'Icon color must be a six-digit hex color or null' });
      return;
    }
    const note = await transaction(async () => {
      if (req.body.portfolioKind !== undefined || req.body.isPublished !== undefined || req.body.parentId !== undefined) {
        await lockProjectPages();
      }
      return guardedResourceSave('notes', String(req.params.id), req.body.expectedUpdatedAt, async () => {
        const existing = await getOne(`${NOTE_PUBLICATION_SELECT} WHERE n.id = $1 AND n.user_id = $2`, [req.params.id, userId]) as any;
        if (!existing) throw Object.assign(new Error('Note not found'), { status: 404 });

        const { title, icon, coverUrl, parentId, sortOrder, isFavorite, isPublished, slug, summary } = req.body;
        const kind = req.body.portfolioKind ?? existing.portfolio_kind ?? 'article';
        const projectKey = req.body.portfolioProjectKey !== undefined ? req.body.portfolioProjectKey || null : existing.portfolio_project_key || null;
        if (projectKey && projectKey !== existing.portfolio_project_key) throw Object.assign(new Error('Publish this note directly as a project.'), { status: 400 });
        const savedMetadata = notePortfolioMetadata(existing.portfolio_metadata);
        const metadata = validatePortfolioFields(kind, projectKey, req.body.portfolioMetadata ?? savedMetadata);
        if (kind !== (existing.portfolio_kind || 'article')) await checkProjectPlacement(existing.id, kind);
        if (metadata.readingFont === undefined && isPortfolioReadingFont(savedMetadata.readingFont)) {
          metadata.readingFont = savedMetadata.readingFont;
        }
        const newTitle = title !== undefined ? title : existing.title;
        const newIcon = icon !== undefined ? icon : existing.icon;
        const newIconColor = req.body.iconColor !== undefined ? req.body.iconColor : existing.icon_color;
        const newCoverUrl = coverUrl !== undefined ? coverUrl : existing.cover_url;
        const newParentId = parentId !== undefined ? parentId : existing.parent_id;
        const newSortOrder = sortOrder !== undefined ? sortOrder : existing.sort_order;
        const blocks = validateTabWrite(req.body.blocks);
        if (blocks !== undefined) await validateArtifactReferences(existing.id, blocks, existing.blocks_json);
        const newBlocksJson = blocks !== undefined ? JSON.stringify(blocks) : existing.blocks_json;
        const newIsFavorite = isFavorite !== undefined ? isFavorite : existing.is_favorite;
        const newIsPublished = isPublished !== undefined ? Boolean(isPublished) : Boolean(existing.is_published);
        const newSlug = slug !== undefined ? (slug ? String(slug).trim().toLowerCase() : null) : existing.slug;
        const newSummary = summary !== undefined ? summary : existing.summary;
        const newPublishedAt = isPublished && !existing.published_at ? new Date() : (!newIsPublished ? null : existing.published_at);

        const updatedRow = await runReturning(
          'UPDATE notes SET title = $1, icon = $2, cover_url = $3, parent_id = $4, sort_order = $5, blocks_json = $6, is_favorite = $7, is_published = $8, slug = $9, summary = $10, published_at = $11, icon_color = $12, portfolio_kind = $13, portfolio_project_key = $14, portfolio_metadata = $15::jsonb, updated_at = clock_timestamp() WHERE id = $16 AND user_id = $17 RETURNING *',
          [newTitle, newIcon, newCoverUrl, newParentId, newSortOrder, newBlocksJson, newIsFavorite, newIsPublished, newSlug, newSummary, newPublishedAt, newIconColor, kind, projectKey, JSON.stringify(metadata), req.params.id, userId]
        );

        if (isPublished === true) {
          await writeNotePublication(updatedRow);
          const row = await getOne(`${NOTE_PUBLICATION_SELECT} WHERE n.id = $1`, [req.params.id]);
          return rowToNote(row);
        }
        if (isPublished === false) await releaseProjectOutline(existing.id);
        return rowToNote(await getOne(`${NOTE_PUBLICATION_SELECT} WHERE n.id = $1`, [req.params.id]));
      });
    });
    res.json({ note });
  } catch (error: any) {
    console.error('[notes/:id PUT] Error:', error.message);
    res.status(error.code === '23505' ? 409 : error.status || 500).json({ error: error.code === '23505' ? 'This slug or project is already linked to another note.' : error.message });
  }
});

router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    await assertNoteOwned(String(req.params.id), userId);
    const deleted = await deleteNoteWithProjectPages(String(req.params.id));
    if (!deleted) {
      res.status(404).json({ error: 'Note not found' });
      return;
    }
    res.json({ success: true });
  } catch (error: any) {
    console.error('[notes/:id DELETE] Error:', error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.put('/:id/move', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const { parentId, sortOrder } = req.body;
    await assertNoteOwned(String(req.params.id), userId);
    await assertOptionalParentOwned(parentId, userId);
    const row = await transaction(async () => {
      await lockProjectPages();
      const updated = await run('UPDATE notes SET parent_id=$1, sort_order=COALESCE($2,sort_order), updated_at=NOW() WHERE id=$3 AND user_id=$4',
        [parentId || null, sortOrder ?? null, req.params.id, userId]);
      if (!updated.rowCount) return;
      return getOne(`${NOTE_PUBLICATION_SELECT} WHERE n.id=$1`, [req.params.id]);
    });

    if (!row) return res.status(404).json({ error: 'Note not found' });
    res.json({ note: rowToNote(row) });
  } catch (error: any) {
    console.error('[notes/:id/move PUT] Error:', error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.put('/batch/reorder', async (req: Request, res: Response) => {
  try {
    const userId = requireUserId(req);
    const { order } = req.body;
    if (!Array.isArray(order)) {
      res.status(400).json({ error: 'order must be an array of { id, sortOrder }' });
      return;
    }

    const byId = new Map<string, number>();
    for (const item of order) {
      if (item && item.id && typeof item.sortOrder === 'number' && Number.isFinite(item.sortOrder)) {
        byId.set(String(item.id), Math.trunc(item.sortOrder));
      }
    }
    if (byId.size > 0) {
      await run(
        `UPDATE notes AS n
         SET sort_order = u.sort_order, updated_at = NOW()
         FROM UNNEST($1::text[], $2::int[]) AS u(id, sort_order)
         WHERE n.id = u.id AND n.user_id = $3`,
        [[...byId.keys()], [...byId.values()], userId]
      );
    }

    res.json({ success: true });
  } catch (error: any) {
    console.error('[notes/batch/reorder PUT] Error:', error.message);
    res.status(error.status || 500).json({ error: error.message });
  }
});

export default router;
