import { randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { PORTFOLIO_CATEGORIES, type PublicPortfolioEntry } from '@memolab/config';
import { getAll, getOne, query } from '../db/pg';
import type { AuthenticatedSession } from '../middleware/auth';

export interface NoteStarStats {
  starCount: number;
  starsWeek: number;
  starsMonth: number;
  starred: boolean;
}

export const EMPTY_STAR_STATS: NoteStarStats = Object.freeze({
  starCount: 0,
  starsWeek: 0,
  starsMonth: 0,
  starred: false,
});

export type PublicMemoSort = 'newest' | 'oldest' | 'title' | 'hot-week' | 'hot-month' | 'popular';

export interface StarVoter {
  voterKey: string;
  userId: string | null;
}

export function resolveStarVoter(req: Request, createIfMissing = false): StarVoter | null {
  const session = req.session as AuthenticatedSession | undefined;
  if (!session) return null;
  if (session.userId) {
    return { voterKey: `user:${session.userId}`, userId: session.userId };
  }
  if (session.starVisitorId) {
    return { voterKey: `visitor:${session.starVisitorId}`, userId: null };
  }
  if (!createIfMissing) return null;
  const visitorId = randomBytes(16).toString('hex');
  session.starVisitorId = visitorId;
  return { voterKey: `visitor:${visitorId}`, userId: null };
}

export async function getNoteStarStats(
  noteIds: string[],
  voterKey?: string | null,
): Promise<Map<string, NoteStarStats>> {
  const uniqueIds = [...new Set(noteIds.filter(Boolean))];
  const stats = new Map<string, NoteStarStats>();
  if (uniqueIds.length === 0) return stats;

  let rows: Array<{
    note_id: string;
    star_count: number | string;
    stars_week: number | string;
    stars_month: number | string;
    starred: boolean;
  }>;
  try {
    rows = await getAll(
      `SELECT
         note_id,
         COUNT(*)::int AS star_count,
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS stars_week,
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int AS stars_month,
         COALESCE(BOOL_OR(voter_key = $2), FALSE) AS starred
       FROM note_stars
       WHERE note_id = ANY($1::text[])
       GROUP BY note_id`,
      [uniqueIds, voterKey || ''],
    );
  } catch (err: any) {
    if (err?.code === '42P01') return stats;
    throw err;
  }

  for (const row of rows) {
    stats.set(row.note_id, {
      starCount: Number(row.star_count) || 0,
      starsWeek: Number(row.stars_week) || 0,
      starsMonth: Number(row.stars_month) || 0,
      starred: Boolean(row.starred),
    });
  }
  return stats;
}

export async function enrichEntriesWithStars<T extends { id: string }>(
  entries: T[],
  voterKey?: string | null,
): Promise<Array<T & NoteStarStats>> {
  if (entries.length === 0) return [];
  const statsMap = await getNoteStarStats(
    entries.map((entry) => entry.id),
    voterKey,
  );
  return entries.map((entry) => ({
    ...entry,
    ...(statsMap.get(entry.id) ?? EMPTY_STAR_STATS),
  }));
}

export async function setPublicNoteStar(
  noteId: string,
  voter: StarVoter,
  desiredStarred?: boolean,
): Promise<(NoteStarStats & { noteId: string }) | null> {
  const published = await getOne<{ id: string }>(
    'SELECT id FROM notes WHERE id = $1 AND is_published = TRUE LIMIT 1',
    [noteId],
  );
  if (!published) return null;

  let shouldStar = desiredStarred;
  if (shouldStar === undefined) {
    const existing = await getOne<{ note_id: string }>(
      'SELECT note_id FROM note_stars WHERE note_id = $1 AND voter_key = $2 LIMIT 1',
      [noteId, voter.voterKey],
    );
    shouldStar = !existing;
  }

  if (shouldStar) {
    await query(
      `INSERT INTO note_stars (note_id, voter_key, user_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (note_id, voter_key) DO NOTHING`,
      [noteId, voter.voterKey, voter.userId],
    );
  } else {
    await query(
      'DELETE FROM note_stars WHERE note_id = $1 AND voter_key = $2',
      [noteId, voter.voterKey],
    );
  }

  const statsMap = await getNoteStarStats([noteId], voter.voterKey);
  return {
    noteId,
    ...(statsMap.get(noteId) ?? { ...EMPTY_STAR_STATS, starred: shouldStar }),
  };
}

export function entryTagsList(entry: Pick<PublicPortfolioEntry, 'tags' | 'technologies' | 'languages'>): string[] {
  return [
    ...new Set(
      [...(entry.tags || []), ...(entry.technologies || []), ...(entry.languages || [])]
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ];
}

export function comparePublicEntries(
  left: PublicPortfolioEntry,
  right: PublicPortfolioEntry,
  sort: PublicMemoSort = 'newest',
): number {
  const leftTime = Date.parse(left.publishedAt || '') || 0;
  const rightTime = Date.parse(right.publishedAt || '') || 0;
  const leftTotal = left.starCount ?? 0;
  const rightTotal = right.starCount ?? 0;
  const leftWeek = left.starsWeek ?? 0;
  const rightWeek = right.starsWeek ?? 0;
  const leftMonth = left.starsMonth ?? 0;
  const rightMonth = right.starsMonth ?? 0;

  if (sort === 'hot-week') {
    return (
      rightWeek - leftWeek ||
      rightMonth - leftMonth ||
      rightTotal - leftTotal ||
      rightTime - leftTime
    );
  }
  if (sort === 'hot-month') {
    return (
      rightMonth - leftMonth ||
      rightWeek - leftWeek ||
      rightTotal - leftTotal ||
      rightTime - leftTime
    );
  }
  if (sort === 'popular') {
    return rightTotal - leftTotal || rightMonth - leftMonth || rightTime - leftTime;
  }
  if (sort === 'oldest') {
    return leftTime - rightTime;
  }
  if (sort === 'title') {
    return (left.title || '').localeCompare(right.title || '', undefined, { sensitivity: 'base' });
  }
  return rightTime - leftTime;
}

export function filterAndSortPublicNotes(
  entries: PublicPortfolioEntry[],
  options: {
    q?: string;
    category?: string;
    tag?: string;
    sort?: string;
  } = {},
): PublicPortfolioEntry[] {
  const q = (options.q || '').trim().toLowerCase();
  const category = (options.category || '').trim().toLowerCase();
  const tag = (options.tag || '').trim().toLowerCase();
  const validSorts = new Set<PublicMemoSort>([
    'newest',
    'oldest',
    'title',
    'hot-week',
    'hot-month',
    'popular',
  ]);
  const sort: PublicMemoSort = validSorts.has(options.sort as PublicMemoSort)
    ? (options.sort as PublicMemoSort)
    : 'newest';

  const filtered = entries.filter((entry) => {
    if (category && category !== 'all' && (entry.category || '').toLowerCase() !== category) {
      return false;
    }
    const tags = entryTagsList(entry);
    if (tag && !tags.some((item) => item.toLowerCase() === tag)) {
      return false;
    }
    if (!q) return true;
    const categoryLabel =
      entry.category && Object.hasOwn(PORTFOLIO_CATEGORIES, entry.category)
        ? PORTFOLIO_CATEGORIES[entry.category as keyof typeof PORTFOLIO_CATEGORIES]
        : '';
    const haystack = [
      entry.title,
      entry.summary,
      entry.projectName,
      entry.category,
      categoryLabel,
      entry.author?.displayName,
      entry.author?.username,
      ...tags,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  return [...filtered].sort((left, right) => comparePublicEntries(left, right, sort));
}
