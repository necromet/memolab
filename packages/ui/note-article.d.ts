import type { ComponentProps, ReactNode } from 'react';
import type { PortfolioMetadata } from '@memolab/config';
import type { NoteDocument } from './note-document';

type ArticleHeaderData = PortfolioMetadata & {
  title?: string | null;
  coverUrl?: string | null;
  summary?: string | null;
  publishedAt?: string | null;
  icon?: string | null;
  iconColor?: string | null;
};

export function NoteArticleHeader(props: {
  page: ArticleHeaderData;
  readingMinutes: number;
  actions?: ReactNode;
  status?: string;
  coverTransitionName?: string;
  onCategoryClick?: (category: string) => void;
  onTagClick?: (tag: string) => void;
}): ReactNode;

export function NoteArticleBody(props: {
  page: { blocks: unknown; reproducibility?: string | null };
} & Pick<ComponentProps<typeof NoteDocument>, 'theme' | 'ignoreInlineFontFamily' | 'artifactAdapter'>): ReactNode;
