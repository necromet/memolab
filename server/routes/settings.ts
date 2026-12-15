import { Router } from 'express';
import { getAll, getOne, query, transaction } from '../db/pg';
import { storageConfig } from '../services/storage/config';
import { dataProjectsConfig } from '../services/dataProjects/config';
import { configuredOAuthProviders, externalDatasetConfig, memberLimits, oauthSignupAllowed, publicRegistrationAllowed } from '../lib/securityConfig';
import { isAdminSession, requireAdmin } from '../middleware/auth';
import { deleteNoteWithProjectPages, lockProjectPages, releaseProjectOutline } from '../services/noteProjectPages';

const router = Router();

router.get('/status', (req, res) => {
  const admin = isAdminSession(req);
  const storage = storageConfig();
  const dataProjects = dataProjectsConfig();
  const externalDatasets = externalDatasetConfig();
  const limits = memberLimits();
  res.set('Cache-Control', 'no-store').json({
    storage: {
      enabled: storage.enabled,
      ...(admin ? { backend: process.env.STORAGE_BACKEND || 'local' } : {}),
      maxUploadBytes: admin ? storage.maxUploadBytes : storage.userMaxUploadBytes,
      userQuotaBytes: storage.userQuotaBytes,
      userMaxUploadBytes: storage.userMaxUploadBytes,
    },
    externalDatasets,
    memberLimits: limits,
    dataProjects: {
      enabled: admin && dataProjects.enabled,
    },
    dashboards: {
      enabled: admin && process.env.NOTE_DASHBOARDS_ENABLED === 'true',
    },
    auth: {
      allowRegistration: publicRegistrationAllowed(),
      oauthProviders: configuredOAuthProviders(),
      oauthSignupAllowed: oauthSignupAllowed(),
    },
  });
});

router.get('/admin/publications', requireAdmin, async (_req, res) => {
  try {
    const rows = await getAll<{
      id: string;
      title: string;
      slug: string | null;
      published_at: string | null;
      canonical_path: string | null;
      author_username: string | null;
      author_display_name: string | null;
    }>(`
      SELECT
        n.id,
        n.title,
        n.slug,
        n.published_at,
        p.snapshot_json->>'canonicalPath' AS canonical_path,
        u.username AS author_username,
        u.display_name AS author_display_name
      FROM notes n
      JOIN note_publications p ON p.note_id = n.id
      LEFT JOIN users u ON u.id = n.user_id
      WHERE n.is_published = TRUE
      ORDER BY n.published_at DESC NULLS LAST, n.updated_at DESC
      LIMIT 200
    `);
    res.set('Cache-Control', 'no-store').json({
      publications: rows.map(row => ({
        id: row.id,
        title: row.title,
        slug: row.slug,
        publishedAt: row.published_at,
        canonicalPath: row.canonical_path,
        authorUsername: row.author_username || 'unknown',
        authorDisplayName: row.author_display_name || row.author_username || 'Unknown',
      })),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Could not load publications' });
  }
});

router.post('/admin/notes/:id/unpublish', requireAdmin, async (req, res) => {
  try {
    const noteId = String(req.params.id);
    const updated = await transaction(async () => {
      await lockProjectPages();
      const row = await getOne<{ id: string }>('SELECT id FROM notes WHERE id = $1', [noteId]);
      if (!row) return false;
      await releaseProjectOutline(noteId);
      await query('UPDATE notes SET is_published = FALSE, published_at = NULL WHERE id = $1', [noteId]);
      return true;
    });
    if (!updated) return res.status(404).json({ error: 'Memo not found' });
    res.json({ success: true });
  } catch (error: any) {
    res.status(error.status || 500).json({ error: error.message || 'Could not unpublish memo' });
  }
});

router.delete('/admin/notes/:id', requireAdmin, async (req, res) => {
  try {
    const deleted = await deleteNoteWithProjectPages(String(req.params.id));
    if (!deleted) return res.status(404).json({ error: 'Memo not found' });
    res.json({ success: true });
  } catch (error: any) {
    res.status(error.status || 500).json({ error: error.message || 'Could not delete memo' });
  }
});

export default router;
