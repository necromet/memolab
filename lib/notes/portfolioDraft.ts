import { validatePortfolioMetadata, type PortfolioMetadata } from '@memolab/config';
import { z } from 'zod';
import { validateNoteDocument } from '../native-agent/noteDocument';
import { noteReviewSchema } from '../native-agent/noteReviewSchema';
import type { ParsedMarkdownNote, TipTapNode } from './noteMarkdown';

export const PORTFOLIO_DRAFT_MAX_BYTES = 512 * 1024;

const httpsUrl = z.string().max(2000).refine(value => {
  if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname && !url.username && !url.password);
  } catch { return false; }
});
const shortText = z.string().trim().min(1).max(500).refine(value => !/[\x00-\x1f]/.test(value));
const draftShape = z.strictObject({
  formatVersion: z.literal(1),
  title: shortText,
  document: z.unknown(),
  portfolio: z.strictObject({
    slug: z.string().max(160).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    summary: shortText,
    coverUrl: httpsUrl.optional(),
    metadata: z.record(z.string(), z.unknown()),
  }),
  assets: z.array(z.strictObject({
    file: z.string().regex(/^assets\/[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp|gif)$/i).max(160),
    section: shortText,
    alt: shortText,
    caption: shortText.optional(),
  })).max(30).optional(),
});

export type PortfolioDraft = Omit<z.infer<typeof draftShape>, 'document' | 'portfolio'> & {
  document: ParsedMarkdownNote['doc'];
  portfolio: Omit<z.infer<typeof draftShape>['portfolio'], 'metadata'> & { metadata: PortfolioMetadata };
};

// The portable subset is deliberately limited to content that can be edited and
// previewed without a Memo connection, resource ID, or executable cell.
const attributes = new Map<string, z.ZodType>([
  ...['doc', 'paragraph', 'text', 'hardBreak', 'bulletList', 'listItem', 'table', 'tableRow', 'tableCell', 'tableHeader']
    .map(type => [type, z.strictObject({}).optional()] as const),
  ['heading', z.strictObject({ level: z.union([z.literal(2), z.literal(3)]) })],
  ['orderedList', z.strictObject({ start: z.number().int().min(1).max(9999) }).optional()],
  ['codeBlock', z.strictObject({ language: z.string().regex(/^[\w+-]{1,32}$/) })],
  ['image', z.strictObject({ src: httpsUrl, alt: shortText, caption: shortText.optional() })],
]);
const linkAttributes = z.strictObject({ href: httpsUrl });
const plainMarks = new Set(['bold', 'italic', 'code']);

function validatePortableNode(node: TipTapNode) {
  const { type, attrs, content, text, marks, ...extra } = node;
  if (Object.keys(extra).length || !attributes.get(type)?.safeParse(attrs).success) {
    throw new Error(`Unsupported portfolio draft block or attributes (${type}).`);
  }
  if (type === 'text' ? !text || content !== undefined : text !== undefined || marks !== undefined) {
    throw new Error('Invalid portfolio draft text.');
  }
  for (const mark of marks ?? []) {
    if (Object.keys(mark).some(key => key !== 'type' && key !== 'attrs') ||
        (mark.type === 'link' ? !linkAttributes.safeParse(mark.attrs).success : !plainMarks.has(mark.type) || mark.attrs !== undefined)) {
      throw new Error('Unsupported portfolio draft text formatting or link.');
    }
  }
  content?.forEach(validatePortableNode);
}

export function parsePortfolioDraft(value: unknown): PortfolioDraft {
  if (new TextEncoder().encode(JSON.stringify(value)).length > PORTFOLIO_DRAFT_MAX_BYTES) {
    throw new Error('Portfolio draft exceeds 512 KB.');
  }
  const parsed = draftShape.safeParse(value);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.');
    if (field === 'formatVersion') throw new Error('Unsupported portfolio draft version.');
    throw new Error(field ? `Invalid portfolio draft field (${field}).` : 'Invalid portfolio draft package.');
  }

  const { document, portfolio, ...draft } = parsed.data;
  if (document == null) throw new Error('The portfolio draft has no document.');
  validateNoteDocument(document);
  const doc = document as PortfolioDraft['document'];
  validatePortableNode(doc);
  noteReviewSchema.nodeFromJSON(doc).check();

  const metadata = validatePortfolioMetadata(portfolio.metadata);
  if (Object.keys(portfolio.metadata).some(key => !Object.hasOwn(metadata, key)) || metadata.supporting !== undefined) {
    throw new Error('Unsupported portfolio project metadata.');
  }
  return { ...draft, document: doc, portfolio: { ...portfolio, metadata } };
}
