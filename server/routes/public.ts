import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { query, transaction } from '../db/pg';
import { serveNoteImage } from './noteImages';
import {
  publicPortfolioEntries,
  findPublicPublication,
  publicPublicationEntry,
  publicPortfolioMarkdown,
  publicProjectArticles,
} from '../services/notePublications';
import {
  enrichEntriesWithStars,
  filterAndSortPublicNotes,
  resolveStarVoter,
  setPublicNoteStar,
} from '../services/noteStars';
import { buildMarkdownFilename } from '../../lib/notes/noteMarkdown';
import { publicProjectNavigation } from '../services/noteProjectPages';
import { publicNoteArtifacts } from './noteArtifacts';
import {
  findLinkedPublication,
  linkedPublicationAssetRoute,
} from '../services/notePublicationInclusions';

export function createPublicRouter() {
  const router = Router();
  const starLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
  });
  router.use(publicNoteArtifacts);

  const serveProjectArticles: RequestHandler = async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const result = await publicProjectArticles(String(req.params.slug));
      if (!result) return res.status(404).json({ error: 'Page not found' });
      res.json(result);
    } catch {
      res.status(500).json({ error: 'Could not load project article' });
    }
  };
  router.get('/pages/:slug/articles', serveProjectArticles);
  router.get('/portfolio/:slug/articles', serveProjectArticles);

  const servePublication: RequestHandler = async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const markdown = req.query.format === 'markdown';
      const page = await transaction(async () => {
        await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const username = req.params.username ? String(req.params.username) : undefined;
        const row = await findPublicPublication(String(req.params.slug), username);
        if (!row) return null;
        if (req.params.linkedId) {
          const { canonicalPath, title } = await publicPublicationEntry(row);
          const scope = {
            parentId: row.note_id,
            revision: row.revision,
            parentPath: canonicalPath,
          };
          const linked = await findLinkedPublication(
            scope,
            String(req.params.linkedId),
          );
          if (!linked) return null;
          return {
            entry: await publicPublicationEntry(linked, true, scope),
            parentPage: { canonicalPath, title },
          };
        }
        const entry = await publicPublicationEntry(row, true);
        return markdown
          ? { entry }
          : {
              entry,
              projectNavigation: await publicProjectNavigation(row.note_id),
            };
      });
      if (!page) return res.status(404).json({ error: 'Page not found' });
      if (markdown) {
        const file = buildMarkdownFilename(
          page.entry.canonicalPath?.split('/').at(-1) || page.entry.title,
        );
        return res
          .attachment(file)
          .type('text/markdown')
          .send(publicPortfolioMarkdown(page.entry));
      }
      const voter = resolveStarVoter(req, false);
      const [enrichedEntry] = await enrichEntriesWithStars([page.entry], voter?.voterKey);
      res.json({ ...page, entry: enrichedEntry });
    } catch {
      res.status(500).json({ error: 'Could not load this page' });
    }
  };
  router.get('/pages/:username/:slug/linked/:linkedId', servePublication);
  router.get('/pages/:username/:slug', servePublication);
  router.get('/pages/:slug/linked/:linkedId', servePublication);
  router.get('/pages/:slug', servePublication);
  router.get('/portfolio/:username/:slug/linked/:linkedId', servePublication);
  router.get('/portfolio/:username/:slug', servePublication);
  router.get('/portfolio/:slug/linked/:linkedId', servePublication);
  router.get('/portfolio/:slug', servePublication);

  router.get('/notes', async (req, res) => {
    try {
      const voter = resolveStarVoter(req, false);
      const listed = (await publicPortfolioEntries()).filter((entry) => entry.canonicalPath);
      const enriched = await enrichEntriesWithStars(listed, voter?.voterKey);
      const notes = filterAndSortPublicNotes(enriched, {
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        tag: typeof req.query.tag === 'string' ? req.query.tag : undefined,
        sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
      });
      res.set('Cache-Control', 'no-store').json({ notes });
    } catch {
      res.status(500).json({ error: 'Could not load published notes' });
    }
  });

  const handleToggleStar: RequestHandler = async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const noteId = String(req.params.noteId || '').trim();
      if (!noteId || noteId.length > 160) {
        return res.status(400).json({ error: 'Invalid memo id' });
      }
      if (req.body?.starred !== undefined && typeof req.body.starred !== 'boolean') {
        return res.status(400).json({ error: 'starred must be true or false' });
      }
      const voter = resolveStarVoter(req, true);
      if (!voter) {
        return res.status(400).json({ error: 'Session required to star a memo' });
      }
      const result = await setPublicNoteStar(noteId, voter, req.body?.starred);
      if (!result) return res.status(404).json({ error: 'Page not found' });
      res.json(result);
    } catch {
      res.status(500).json({ error: 'Could not update star' });
    }
  };
  router.post('/notes/:noteId/star', starLimiter, handleToggleStar);
  router.post('/pages/:noteId/star', starLimiter, handleToggleStar);

  router.get('/notes/:noteId/images/:imageId', serveNoteImage(true));
  router.get(
    `${linkedPublicationAssetRoute}/images/:imageId`,
    serveNoteImage(true, false, true),
  );

  router.get('/notes/:slug', async (req, res) => {
    try {
      const row = await findPublicPublication(String(req.params.slug));
      res.set('Cache-Control', 'no-store');
      if (!row) return res.status(404).json({ error: 'Page not found' });
      const entry = await publicPublicationEntry(row, true);
      const voter = resolveStarVoter(req, false);
      const [enriched] = await enrichEntriesWithStars([entry], voter?.voterKey);
      res.json({ note: enriched });
    } catch {
      res.status(500).json({ error: 'Could not load published note' });
    }
  });

  return router;
}

export default createPublicRouter();
