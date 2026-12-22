import React from 'react';
import { PORTFOLIO_CATEGORIES, PORTFOLIO_RESOURCE_LABELS } from '@memolab/config';
import { FiArrowUpRight, FiCalendar, FiClock, FiFolder } from 'react-icons/fi';
import { LinkDestinationIcon, TechnologyIcon } from './identity-icons.jsx';
import { NoteDocument, NoteImage, safeNoteUrl } from './note-document.jsx';
import { NoteIcon } from './note-icons.jsx';

export function NoteArticleHeader({
  page,
  readingMinutes,
  actions,
  status,
  coverTransitionName,
  onCategoryClick,
  onTagClick,
}) {
  const tags = [...new Set([...(page.languages || []), ...(page.technologies || []), ...(page.tags || [])]
    .map(tag => tag.trim()).filter(Boolean))];
  const categoryLabel = page.category && Object.hasOwn(PORTFOLIO_CATEGORIES, page.category)
    ? PORTFOLIO_CATEGORIES[page.category]
    : null;
  const specifications = [['Role', page.role], ['Period', page.period], ['Status', page.status]]
    .filter(([, value]) => value?.trim());
  const links = [
    ['GitHub', page.githubLink],
    ['Live demo', page.demoUrl],
    ...(page.resources || []).flatMap(({ type, url }) =>
      Object.hasOwn(PORTFOLIO_RESOURCE_LABELS, type) ? [[PORTFOLIO_RESOURCE_LABELS[type], url]] : []),
  ].map(([label, url]) => [label, safeNoteUrl(url?.trim())]).filter(([, href]) => href);
  const date = page.publishedAt ? new Date(page.publishedAt) : null;
  const publishedDate = date && Number.isFinite(date.getTime()) ? date : null;

  return <header className="article-header">
    {page.coverUrl && (
      <div
        className="article-cover-frame"
        style={coverTransitionName ? { viewTransitionName: coverTransitionName } : undefined}
      >
        <NoteImage src={page.coverUrl} alt="" className="article-cover" />
      </div>
    )}
    <div
      className="article-heading"
      style={!page.coverUrl && coverTransitionName ? { viewTransitionName: coverTransitionName } : undefined}
    >
      <span className="article-emblem" aria-hidden="true">
        <NoteIcon icon={page.icon || 'FileText'} size={24} style={{ color: page.iconColor || 'var(--neon-color)' }} />
      </span>
      <h1 className="article-title">{page.title || 'Untitled'}</h1>
    </div>
    {page.summary?.trim() && <p className="article-summary">{page.summary.trim()}</p>}
    {(categoryLabel || tags.length > 0) && <ul className="article-tags" role="list" aria-label="Category, technologies and tags">
      {categoryLabel && (
        <li key={`cat-${page.category}`} className="article-category-chip">
          {onCategoryClick ? (
            <button
              type="button"
              className="article-tag-button"
              onClick={() => onCategoryClick(page.category)}
            >
              <FiFolder size={14} aria-hidden="true" />
              <span>{categoryLabel}</span>
            </button>
          ) : (
            <>
              <FiFolder size={14} aria-hidden="true" />
              <span>{categoryLabel}</span>
            </>
          )}
        </li>
      )}
      {tags.map(tag => (
        <li key={tag}>
          {onTagClick ? (
            <button
              type="button"
              className="article-tag-button"
              onClick={() => onTagClick(tag)}
            >
              <TechnologyIcon name={tag} size={15} />
              <span>{tag}</span>
            </button>
          ) : (
            <>
              <TechnologyIcon name={tag} size={15} />
              {tag}
            </>
          )}
        </li>
      ))}
    </ul>}
    {specifications.length > 0 && <dl className="article-specifications">
      {specifications.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value.trim()}</dd></div>)}
    </dl>}
    <div className="article-toolbar">
      {(publishedDate || readingMinutes > 0) && <div className="article-meta">
        {publishedDate && <span><FiCalendar aria-hidden="true" /><time dateTime={publishedDate.toISOString()}>{publishedDate.toLocaleDateString(undefined, { dateStyle: 'long' })}</time></span>}
        {readingMinutes > 0 && <span><FiClock aria-hidden="true" />{readingMinutes} min read</span>}
      </div>}
      {links.length > 0 && <div className="article-resources">
        {links.map(([label, href]) => <a href={href} key={label} className="article-resource" target="_blank" rel="noopener noreferrer">
          <LinkDestinationIcon href={href} size={16} monochrome /><span>{label}</span><FiArrowUpRight aria-hidden="true" />
        </a>)}
      </div>}
      {actions && <div className="article-actions">{actions}</div>}
    </div>
    {status !== undefined && <p className="article-copy-status" role="status">{status}</p>}
  </header>;
}

export function NoteArticleBody({ page, theme, ignoreInlineFontFamily, artifactAdapter }) {
  return <>
    <NoteDocument blocks={page.blocks} theme={theme} className="article-content" ignoreInlineFontFamily={ignoreInlineFontFamily} artifactAdapter={artifactAdapter} />
    {page.reproducibility?.trim() && <section id="article-reproducibility" className="article-content article-reproducibility">
      <h2>Reproducibility</h2>
      <p>{page.reproducibility.trim()}</p>
    </section>}
  </>;
}
