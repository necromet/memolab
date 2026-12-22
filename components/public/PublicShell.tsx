import React, { useEffect, useId, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Menu, Moon, Sun, Terminal, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { PUBLIC_SITE_FEATURES } from '../../lib/publicFeatures';
import { MemoLogo } from '../shared/MemoLogo';
import { cn } from '../../lib/utils';

export interface PublicShellProps {
  children: React.ReactNode;
  themeSettings?: ReturnType<typeof useThemeSettings>;
  mainClassName?: string;
}

interface NavItem {
  to: string;
  label: string;
  match: (pathname: string) => boolean;
}

const PUBLIC_NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Home', match: (p) => p === '/' },
  ...(PUBLIC_SITE_FEATURES.showPublicMemos
    ? [{ to: '/p', label: 'Public Memos', match: (p: string) => p === '/p' || p.startsWith('/p/') }]
    : []),
  { to: '/features', label: 'Features', match: (p) => p.startsWith('/features') },
  { to: '/docs/guide', label: 'Docs', match: (p) => p.startsWith('/docs/guide') },
  { to: '/docs', label: 'Quick Start', match: (p) => p === '/docs' || p === '/docs/' },
  { to: '/about', label: 'About', match: (p) => p.startsWith('/about') },
];

const THEME_PILL_SPRING = { type: 'spring' as const, visualDuration: 0.26, bounce: 0.15 };

const THEME_OPTIONS = [
  { id: 'memolab-light', label: 'Light', icon: Sun },
  { id: 'memolab-dark', label: 'Dark', icon: Moon },
  { id: 'memolab-terminal', label: 'Terminal', icon: Terminal },
] as const;

export function PublicThemeSwitcher({
  themeSettings,
  compact = true,
}: {
  themeSettings?: ReturnType<typeof useThemeSettings>;
  compact?: boolean;
}) {
  const groupId = useId();
  const reduceMotion = useReducedMotion();
  if (!themeSettings) return null;

  return (
    <LayoutGroup id={`public-theme-${groupId}`}>
      <div
        role="group"
        aria-label="Theme appearance"
        className="inline-flex items-center gap-0.5 rounded-field border border-base-300 bg-base-200/75 p-0.5 shrink-0"
      >
        {THEME_OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const active = themeSettings.daisyTheme === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => themeSettings.setDaisyTheme(opt.id)}
              aria-pressed={active}
              aria-label={`${opt.label} theme`}
              title={`${opt.label} theme`}
              className={cn(
                'relative btn border-0 rounded-[calc(var(--radius-field)-3px)] transition-[color] duration-150',
                compact
                  ? 'btn-square h-7 w-7 min-h-7 min-w-7 p-0'
                  : 'btn-sm h-9 min-h-9 px-2.5 gap-1.5',
                active
                  ? 'text-primary font-semibold bg-transparent hover:bg-transparent'
                  : 'btn-ghost text-base-content/70 hover:text-base-content',
              )}
            >
              {active && (
                <motion.span
                  layoutId={`theme-pill-${groupId}`}
                  transition={reduceMotion ? { duration: 0.12 } : THEME_PILL_SPRING}
                  className="absolute inset-0 rounded-[calc(var(--radius-field)-3px)] bg-base-100 shadow-xs"
                  aria-hidden="true"
                />
              )}
              <Icon size={13} className="relative z-10" aria-hidden="true" />
              {!compact && <span className="relative z-10 text-xs">{opt.label}</span>}
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}

export function PublicShell({
  children,
  themeSettings,
  mainClassName,
}: PublicShellProps) {
  const { authenticated } = useAuth();
  const location = useLocation();
  const reduceMotion = useReducedMotion();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
    if (!location.hash) window.scrollTo(0, 0);
  }, [location.pathname, location.hash]);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 8);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const authPage = location.pathname === '/login' || location.pathname === '/register';
  const returnTo = authPage ? new URLSearchParams(location.search).get('returnTo') : null;
  const authQuery = returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : '';

  return (
    <div className="public-site min-h-screen flex flex-col bg-base-100 text-base-content">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 btn btn-primary btn-sm"
      >
        Skip to main content
      </a>

      <header
        className={cn(
          'sticky top-0 z-40 border-b bg-base-100/92 backdrop-blur-md transition-[border-color,box-shadow] duration-200',
          scrolled ? 'border-base-300 shadow-xs' : 'border-base-300/70',
        )}
      >
        <div className="navbar max-w-6xl mx-auto px-4 sm:px-6 min-h-16 sm:min-h-[76px] flex items-center justify-between gap-1.5">
          {/* Left: Brand mark + desktop navigation (inline flex prevents overlap at every width) */}
          <div className="flex items-center gap-5 lg:gap-12 min-w-0">
            <Link
              to="/"
              aria-label={`${MEMOLAB_BRAND_NAME} home`}
              className="inline-flex items-center py-1 rounded-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary shrink-0"
            >
              <MemoLogo height={28} className="max-sm:max-w-[25vw]" decorative />
              <span className="sr-only">{MEMOLAB_BRAND_NAME}</span>
            </Link>

            <nav aria-label="Primary navigation" className="hidden lg:flex items-center min-w-0">
              <ul className="flex items-center gap-0.5 lg:gap-1">
                {PUBLIC_NAV_ITEMS.map((item) => {
                  const active = item.match(location.pathname);
                  return (
                    <li key={item.to} className="shrink-0">
                      <Link
                        to={item.to}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'btn btn-ghost btn-sm h-8 min-h-8 px-2.5 lg:px-3 text-sm font-medium whitespace-nowrap transition-[background-color,color] duration-150',
                          active
                            ? 'text-primary font-semibold'
                            : 'text-base-content/75 hover:text-base-content hover:bg-base-200/75',
                        )}
                      >
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <div className={cn('hidden sm:flex', PUBLIC_SITE_FEATURES.showAuthLinks && 'sm:mr-2')}>
              <PublicThemeSwitcher themeSettings={themeSettings} compact />
            </div>

            {PUBLIC_SITE_FEATURES.showAuthLinks && (
              authenticated ? (
                <Link to="/notes" className="btn btn-primary btn-sm h-10 gap-1.5 sm:px-4">
                  Open workspace
                  <ArrowRight size={15} className="hidden sm:block" aria-hidden="true" />
                </Link>
              ) : (
                <>
                  <Link
                    to={`/login${authQuery}`}
                    aria-current={location.pathname === '/login' ? 'page' : undefined}
                    className="btn btn-outline border-base-300 h-10 px-2 sm:px-4 text-[13px] sm:text-sm"
                  >
                    Login
                  </Link>
                  <Link
                    to={`/register${authQuery}`}
                    aria-current={location.pathname === '/register' ? 'page' : undefined}
                    className="btn btn-primary h-10 px-3 sm:px-5 text-[13px] sm:text-sm"
                  >
                    Register
                  </Link>
                </>
              )
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((open) => !open)}
              aria-expanded={mobileMenuOpen}
              aria-controls="public-mobile-nav"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="btn btn-ghost btn-square h-10 w-10 min-h-10 min-w-10 lg:hidden shrink-0"
            >
              {mobileMenuOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {mobileMenuOpen && (
            <motion.div
              id="public-mobile-nav"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.11 } }
                  : { opacity: 0, y: -4, transition: { duration: 0.14, ease: [0.23, 1, 0.32, 1] } }
              }
              transition={{ duration: reduceMotion ? 0.12 : 0.2, ease: [0.23, 1, 0.32, 1] }}
              className="lg:hidden border-t border-base-300 bg-base-100/98 backdrop-blur-md px-4 py-3 space-y-3 shadow-sm"
            >
              <nav aria-label="Mobile navigation">
                <ul className="menu menu-sm w-full p-0 gap-1">
                  {PUBLIC_NAV_ITEMS.map((item) => {
                    const active = item.match(location.pathname);
                    return (
                      <li key={item.to}>
                        <Link
                          to={item.to}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'min-h-11 flex items-center text-sm',
                            active ? 'menu-active font-semibold' : undefined,
                          )}
                        >
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>

              {themeSettings && (
                <div className="pt-2.5 border-t border-base-300 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-base-content/75">Appearance</span>
                  <PublicThemeSwitcher themeSettings={themeSettings} compact={false} />
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <main id="main-content" tabIndex={-1} className={cn('flex-1 outline-none', mainClassName)}>
        {children}
      </main>

      <footer className="border-t border-base-300 bg-base-200/55 text-base-content">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-12">
          <div className="footer sm:footer-horizontal gap-8">
            <aside className="max-w-xs space-y-3">
              <Link
                to="/"
                aria-label={`${MEMOLAB_BRAND_NAME} home`}
                className="inline-flex items-center rounded-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <MemoLogo height={22} decorative />
                <span className="sr-only">{MEMOLAB_BRAND_NAME}</span>
              </Link>
              <p className="text-xs text-base-content/70 leading-relaxed">
                Open-source analytical notebook with browser DuckDB-WASM, Pyodide, BI charts, and public publishing.
              </p>
              <span className="badge badge-outline badge-xs border-base-300 font-mono text-base-content/70">
                MIT License
              </span>
            </aside>

            <nav aria-label="Product pages">
              <h2 className="footer-title text-base-content/70 opacity-100">Product</h2>
              <Link to="/" className="link link-hover text-sm py-1 inline-flex items-center">Home</Link>
              {PUBLIC_SITE_FEATURES.showPublicMemos && (
                <Link to="/p" className="link link-hover text-sm py-1 inline-flex items-center">Public Memos</Link>
              )}
              <Link to="/features" className="link link-hover text-sm py-1 inline-flex items-center">Features</Link>
              <Link to="/docs/guide" className="link link-hover text-sm py-1 inline-flex items-center">Documentation</Link>
              <Link to="/docs/guide#slash-commands" className="link link-hover text-sm py-1 inline-flex items-center">Slash Commands</Link>
              {PUBLIC_SITE_FEATURES.showAuthLinks && (
                authenticated ? (
                  <Link to="/notes" className="link link-hover text-sm py-1">Open workspace</Link>
                ) : (
                  <>
                    <Link to={`/login${authQuery}`} className="link link-hover text-sm py-1">Login</Link>
                    <Link to={`/register${authQuery}`} className="link link-hover text-sm py-1">Register</Link>
                  </>
                )
              )}
            </nav>

            <nav aria-label="Self-hosting documentation">
              <h2 className="footer-title text-base-content/70 opacity-100">Self-Hosting</h2>
              <Link to="/docs" className="link link-hover text-sm py-1 inline-flex items-center">Quick Start</Link>
              <Link to="/docs#skill" className="link link-hover text-sm py-1 inline-flex items-center">/memolab-pack Skill</Link>
              <Link to="/docs#docker" className="link link-hover text-sm py-1 inline-flex items-center">Docker Compose</Link>
              <Link to="/docs#env" className="link link-hover text-sm py-1 inline-flex items-center">Environment Variables</Link>
              <Link to="/docs#scripts" className="link link-hover text-sm py-1 inline-flex items-center">NPM Scripts</Link>
            </nav>

            <nav aria-label="Open source project">
              <h2 className="footer-title text-base-content/70 opacity-100">Open Source</h2>
              <Link to="/about" className="link link-hover text-sm py-1 inline-flex items-center">About Memolab</Link>
              <Link to="/about#architecture" className="link link-hover text-sm py-1 inline-flex items-center">Architecture</Link>
              <Link to="/about#contributing" className="link link-hover text-sm py-1 inline-flex items-center">Contributing</Link>
              <Link to="/about#license" className="link link-hover text-sm py-1 inline-flex items-center">MIT License</Link>
            </nav>
          </div>
        </div>
      </footer>
    </div>
  );
}
