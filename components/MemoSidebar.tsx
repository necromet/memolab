import React, { useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BookOpen,
  ChevronDown,
  FileUp,
  Globe,
  HardDrive,
  Home,
  LogOut,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  Settings,
  Star,
  StarOff,
  Trash2,
} from 'lucide-react';
import type { NoteSummary, PublicUser } from '../types';
import type { NotesControls } from './notes/NotesPanel';
import { NoteIcon } from '@memolab/ui/note-icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu';
import { Input } from './ui/input';
import { MEMOLAB_BRAND_NAME } from '../lib/brand';
import { MemoLogo } from './shared/MemoLogo';
import { cn } from '../lib/utils';

type NoteGroups = { published: NoteSummary[]; unpublished: NoteSummary[] };

function groupNotesByPublication(notes: NoteSummary[], search: string): NoteGroups {
  const groups: NoteGroups = { published: [], unpublished: [] };
  for (const note of notes) {
    const children = groupNotesByPublication(note.children ?? [], search);
    const status = note.isPublished ? 'published' : 'unpublished';
    const otherStatus = note.isPublished ? 'unpublished' : 'published';
    if ((note.title || 'Untitled').toLowerCase().includes(search) || children[status].length > 0) {
      groups[status].push({ ...note, children: children[status] });
    }
    groups[otherStatus].push(...children[otherStatus]);
  }
  for (const group of Object.values(groups)) {
    group.sort((a, b) => Number(b.isFavorite === true) - Number(a.isFavorite === true));
  }
  return groups;
}

const NoteSidebarItem: React.FC<{
  note: NoteSummary;
  depth: number;
  selectedNoteId: string | null;
  controls: NotesControls;
  onSelectMobile?: () => void;
}> = ({ note, depth, selectedNoteId, controls, onSelectMobile }) => {
  const [expanded, setExpanded] = useState(true);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(note.title);
  const renameAfterClose = useRef(false);
  const hasChildren = Boolean(note.children && note.children.length > 0);
  const isActive = selectedNoteId === note.id;

  const handleRename = () => {
    if (renameValue.trim() && renameValue.trim() !== note.title) {
      controls.onRenameNote(note.id, renameValue.trim());
    }
    setIsRenaming(false);
  };

  return (
    <div>
      <div
        className={cn(
          'group flex w-full min-w-0 items-center gap-1 pr-1.5 py-1 rounded-field text-xs motion-safe:transition-colors',
          isActive
            ? 'bg-primary/15 text-base-content font-medium'
            : 'text-base-content/75 hover:bg-base-content/5',
        )}
        style={{ paddingLeft: `${Math.min(depth, 4) * 12 + 8}px` }}
      >
        {hasChildren && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(!expanded);
            }}
            className="ui-icon-button btn btn-ghost btn-square btn-xs h-7 min-h-7 w-7 text-base-content/65"
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${note.title || 'Untitled'}`}
            aria-expanded={expanded}
          >
            <ChevronDown size={12} className={`transition-transform duration-[180ms] ease-[var(--ease-out)] ${expanded ? '' : '-rotate-90'}`} />
          </button>
        )}

        <span className={cn('shrink-0 flex items-center', isActive ? 'text-primary' : 'text-base-content/70')}>
          <NoteIcon icon={note.icon} size={15} style={note.iconColor ? { color: note.iconColor } : undefined} />
        </span>

        {isRenaming ? (
          <input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={handleRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleRename();
              if (e.key === 'Escape') setIsRenaming(false);
            }}
            className="input input-xs input-ghost flex-1 min-w-0 h-6 px-1.5 text-xs text-base-content focus:outline-none"
            autoFocus
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <button
            type="button"
            className="flex-1 min-w-0 truncate text-left py-0.5 cursor-pointer"
            onClick={() => {
              controls.onSelectNote(note.id);
              onSelectMobile?.();
            }}
            title={note.title || 'Untitled'}
            aria-current={isActive ? 'page' : undefined}
          >
            {note.title || 'Untitled'}
          </button>
        )}

        {note.isFavorite && (
          <Star size={10} className="text-primary fill-primary shrink-0" />
        )}

        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Page options for ${note.title || 'Untitled'}`}
              className={cn(
                'ui-icon-button btn btn-ghost btn-square btn-xs h-7 min-h-7 w-7 shrink-0 text-base-content/70 hover:text-base-content',
                'opacity-0 motion-safe:transition-opacity group-hover:opacity-100 group-focus-within:opacity-100',
                'data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100',
              )}
            >
              <MoreHorizontal size={12} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44" onCloseAutoFocus={event => {
            if (!renameAfterClose.current) return;
            renameAfterClose.current = false;
            event.preventDefault();
            setRenameValue(note.title);
            setIsRenaming(true);
          }}>
            <DropdownMenuItem onSelect={() => controls.onCreateNote(note.id)}>
              <Plus aria-hidden="true" /> Add sub-page
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { renameAfterClose.current = true; }}>
              <Pencil aria-hidden="true" /> Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => controls.onToggleFavorite(note.id, note.isFavorite)}>
              {note.isFavorite ? <StarOff aria-hidden="true" /> : <Star aria-hidden="true" />}
              {note.isFavorite ? 'Unfavorite' : 'Favorite'}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-error data-[highlighted]:text-error" onSelect={() => controls.onDeleteNote(note.id)}>
              <Trash2 aria-hidden="true" /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {hasChildren && (
        <div
          className="sidebar-tree-collapse"
          data-open={expanded ? 'true' : 'false'}
          aria-hidden={!expanded || undefined}
          inert={!expanded || undefined}
        >
          <div className="sidebar-tree-collapse-inner">
            {note.children!.map((child) => (
              <NoteSidebarItem
                key={child.id}
                note={child}
                depth={depth + 1}
                selectedNoteId={selectedNoteId}
                controls={controls}
                onSelectMobile={onSelectMobile}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export interface MemoSidebarProps {
  isOpen: boolean;
  onCloseMobile: () => void;
  onToggleCollapse: () => void;
  notesControls: NotesControls | null;
  storageSidebarContent?: React.ReactNode;
  user: PublicUser | null;
  onLogout: () => Promise<void>;
}

export default function MemoSidebar({
  isOpen: _isOpen,
  onCloseMobile,
  onToggleCollapse,
  notesControls,
  storageSidebarContent,
  user,
  onLogout,
}: MemoSidebarProps) {
  const location = useLocation();
  const [searchQuery, setSearchQuery] = useState('');
  const cleanSearch = searchQuery.trim().toLowerCase();

  const grouped = useMemo(() => {
    if (!notesControls) return { published: [], unpublished: [] };
    return groupNotesByPublication(notesControls.notes, cleanSearch);
  }, [notesControls, cleanSearch]);

  return (
    <aside
      aria-label="Memolab navigation"
      className="flex flex-col w-64 shrink-0 h-full border-r border-base-300 bg-base-200 text-base-content select-none"
    >
      <div className="h-12 px-3 flex items-center justify-between border-b border-base-300 shrink-0">
        <Link
          to="/notes"
          onClick={onCloseMobile}
          aria-label={MEMOLAB_BRAND_NAME}
          className="inline-flex items-center py-1 rounded-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <MemoLogo height={24} decorative />
          <span className="sr-only">{MEMOLAB_BRAND_NAME}</span>
        </Link>
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Collapse sidebar"
          aria-label="Collapse sidebar"
          className="btn btn-ghost btn-square btn-xs text-base-content/70 hover:text-base-content"
        >
          <PanelLeftClose size={15} aria-hidden="true" />
        </button>
      </div>

      {notesControls && (
        <div className="p-2.5 space-y-2 border-b border-base-300 shrink-0">
          <label className="input input-sm w-full bg-base-100">
            <Search size={13} aria-hidden="true" className="opacity-50 shrink-0" />
            <input
              type="search"
              aria-label="Search pages"
              placeholder="Search pages…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="grow text-xs"
            />
          </label>
          <div className="join w-full">
            <button
              type="button"
              onClick={() => {
                notesControls.onCreateNote(null);
                onCloseMobile();
              }}
              className="btn btn-sm btn-soft btn-primary join-item flex-1 justify-center gap-1.5 text-xs"
            >
              <Plus size={13} aria-hidden="true" />
              <span>New page</span>
            </button>
            <button
              type="button"
              onClick={() => {
                notesControls.onImportMarkdown();
                onCloseMobile();
              }}
              title="Import Markdown"
              aria-label="Import Markdown"
              className="btn btn-sm btn-outline border-base-300 join-item px-2.5"
            >
              <FileUp size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto px-2 py-2.5 space-y-4">
        {notesControls ? (
          notesControls.loading ? (
            <div role="status" className="px-2 py-2 flex items-center gap-2 text-xs text-base-content/70">
              <span className="loading loading-spinner loading-xs" aria-hidden="true" />
              <span>Loading pages…</span>
            </div>
          ) : notesControls.loadError && notesControls.notes.length === 0 ? (
            <div className="space-y-2 px-2 py-2 text-xs">
              <p role="alert">Pages could not be loaded.</p>
              <button type="button" className="btn btn-outline btn-xs" onClick={notesControls.onReload}>Try again</button>
            </div>
          ) : grouped.published.length === 0 && grouped.unpublished.length === 0 ? (
            <p className="px-2 py-2 text-xs text-base-content/70">
              {cleanSearch ? 'No matching pages' : 'No pages yet'}
            </p>
          ) : (
            <>
              {grouped.published.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-base-content/65">
                    Published
                  </div>
                  <div className="space-y-0.5">
                    {grouped.published.map((note) => (
                      <NoteSidebarItem
                        key={note.id}
                        note={note}
                        depth={0}
                        selectedNoteId={notesControls.selectedNoteId}
                        controls={notesControls}
                        onSelectMobile={onCloseMobile}
                      />
                    ))}
                  </div>
                </div>
              )}
              {grouped.unpublished.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-base-content/65">
                    Pages
                  </div>
                  <div className="space-y-0.5">
                    {grouped.unpublished.map((note) => (
                      <NoteSidebarItem
                        key={note.id}
                        note={note}
                        depth={0}
                        selectedNoteId={notesControls.selectedNoteId}
                        controls={notesControls}
                        onSelectMobile={onCloseMobile}
                      />
                    ))}
                  </div>
                </div>
              )}
            </>
          )
        ) : storageSidebarContent ? (
          <div className="space-y-2">
            <ul className="menu menu-sm w-full p-0">
              <li>
                <Link
                  to="/notes"
                  onClick={onCloseMobile}
                >
                  <BookOpen size={14} aria-hidden="true" />
                  <span>Workspace memos</span>
                </Link>
              </li>
            </ul>
            <div className="border-t border-base-300 pt-1" onClick={(e) => {
              if ((e.target as HTMLElement).closest('a')) onCloseMobile();
            }}>
              {storageSidebarContent}
            </div>
          </div>
        ) : (
          <ul className="menu menu-sm w-full p-0">
            <li>
              <Link
                to="/notes"
                onClick={onCloseMobile}
                className={location.pathname.startsWith('/notes') ? 'menu-active' : undefined}
              >
                <BookOpen size={14} aria-hidden="true" />
                <span>Workspace memos</span>
              </Link>
            </li>
          </ul>
        )}
      </div>

      <div className="p-2 border-t border-base-300 space-y-2 shrink-0">
        <ul className="menu menu-sm w-full p-0 gap-0.5">
          <li>
            <Link to="/" onClick={onCloseMobile}>
              <Home size={14} aria-hidden="true" />
              <span>Project home</span>
            </Link>
          </li>
          <li>
            <Link to="/p" onClick={onCloseMobile}>
              <Globe size={14} aria-hidden="true" />
              <span>Public Memos</span>
            </Link>
          </li>
          <li>
            <Link
              to="/storage"
              onClick={onCloseMobile}
              className={location.pathname.startsWith('/storage') ? 'menu-active' : undefined}
            >
              <HardDrive size={14} aria-hidden="true" />
              <span>Storage</span>
            </Link>
          </li>
          <li>
            <Link
              to="/settings"
              onClick={onCloseMobile}
              className={location.pathname === '/settings' ? 'menu-active' : undefined}
            >
              <Settings size={14} aria-hidden="true" />
              <span>Settings</span>
            </Link>
          </li>
        </ul>

        {user && (
          <div className="px-2.5 py-2 rounded-box border border-base-300 bg-base-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="avatar avatar-placeholder shrink-0">
                <div className="bg-primary text-primary-content w-7 rounded-full text-xs font-semibold">
                  <span>{(user.displayName || user.username || 'U').slice(0, 1).toUpperCase()}</span>
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium truncate text-base-content">
                  {user.displayName || user.username}
                </div>
                <div className="text-[11px] font-mono truncate text-base-content/65">
                  @{user.username}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void onLogout()}
              title="Sign out"
              aria-label="Sign out"
              className="ui-icon-button btn btn-ghost btn-square btn-xs h-7 min-h-7 w-7 text-base-content/70 hover:text-base-content shrink-0"
            >
              <LogOut size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
