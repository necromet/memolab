import { Tooltip } from './tooltip.jsx';

export { Tooltip };

export function SiteLinks({ currentSite, publicOrigin = '/p', workspaceOrigin = '/notes', className = '' }) {
  return (
    <nav className={`memolab-site-links ${className}`} aria-label="Memolab navigation">
      <a href={workspaceOrigin} aria-current={currentSite === 'workspace' ? 'page' : undefined}>Workspace</a>
      <a href={publicOrigin} aria-current={currentSite === 'public' ? 'page' : undefined}>Published</a>
    </nav>
  );
}

export function SiteFooter({ children, className = '', ...props }) {
  return (
    <footer className={`memolab-site-footer ${className}`} {...props}>
      {children ?? <p>Memolab — Open-source interactive notebook &amp; publishing platform</p>}
    </footer>
  );
}

export function ThemeToggle({ theme, onToggle, children, className = '', ...props }) {
  const label = `Switch to ${theme === 'light' ? 'dark' : 'light'} mode`;
  const isDark = theme === 'dark';
  return (
    <Tooltip content={label} side="bottom">
      <button
        type="button"
        className={`memolab-theme-toggle ${className}`}
        onClick={onToggle}
        aria-label={label}
        role="switch"
        aria-checked={isDark}
        {...props}
      >
        {children ?? (
          <span className={`memolab-theme-slider ${isDark ? 'dark' : 'light'}`}>
            <span className={`memolab-theme-slider-circle ${isDark ? 'is-dark' : ''}`} />
          </span>
        )}
      </button>
    </Tooltip>
  );
}
