import { Router, type Request, type Response, type RequestHandler } from 'express';
import { query, transaction } from '../db/pg';
import { serveNoteImage } from './noteImages';
import {
  publicPortfolioEntries,
  findPublicPublication,
  publicPublicationEntry,
  publicPortfolioMarkdown,
  publicProjectArticles,
} from '../services/notePublications';
import { buildMarkdownFilename } from '../../lib/notes/noteMarkdown';
import { publicProjectNavigation } from '../services/noteProjectPages';
import { publicNoteArtifacts } from './noteArtifacts';
import {
  findLinkedPublication,
  linkedPublicationAssetRoute,
} from '../services/notePublicationInclusions';

export function createPublicRouter() {
  const router = Router();
  router.use(publicNoteArtifacts);

  router.get('/projects', async (_req: Request, res: Response) => {
    try {
      const projects = (await publicPortfolioEntries())
        .filter((entry) => entry.kind === 'project')
        .map((entry) => ({
          id: entry.projectKey || entry.slug,
          title: entry.title,
          description: entry.summary || '',
          technologies: entry.technologies || [],
          logo: entry.logo || '',
          githubLink: entry.githubLink,
        }));
      res.set('Cache-Control', 'no-store').json({ projects });
    } catch {
      res.status(500).json({ error: 'Could not load projects' });
    }
  });

  const serveEntries: RequestHandler = async (_req, res) => {
    try {
      const entries = await publicPortfolioEntries();
      res.set('Cache-Control', 'no-store').json({ entries });
    } catch {
      res.status(500).json({ error: 'Could not load published pages' });
    }
  };
  router.get('/pages', serveEntries);
  router.get('/portfolio', serveEntries);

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
        const row = await findPublicPublication(String(req.params.slug));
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
      res.json(page);
    } catch {
      res.status(500).json({ error: 'Could not load this page' });
    }
  };
  router.get('/pages/:slug', servePublication);
  router.get('/pages/:slug/linked/:linkedId', servePublication);
  router.get('/portfolio/:slug', servePublication);
  router.get('/portfolio/:slug/linked/:linkedId', servePublication);

  router.get('/notes', async (_req, res) => {
    try {
      res.set('Cache-Control', 'no-store').json({
        notes: (await publicPortfolioEntries())
          .filter((entry) => entry.canonicalPath)
          .sort(
            (left, right) =>
              (Date.parse(right.publishedAt || '') || 0) -
              (Date.parse(left.publishedAt || '') || 0),
          ),
      });
    } catch {
      res.status(500).json({ error: 'Could not load published notes' });
    }
  });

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
      res.json({ note: await publicPublicationEntry(row, true) });
    } catch {
      res.status(500).json({ error: 'Could not load published note' });
    }
  });

  return router;
}

export default createPublicRouter();
