import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { Download, Menu, PanelLeft } from 'lucide-react';
import { useAuth } from './hooks/useAuth';
import { useThemeSettings } from './hooks/useThemeSettings';
import { useLabDocumentTitle } from './hooks/useLabDocumentTitle';
import { PUBLIC_SITE_FEATURES } from './lib/publicFeatures';
import { NoteKernelRegistry } from './lib/notes/wasm/noteKernelRegistry';
import { AppLoadingScreen } from './components/shared/AppLoadingScreen';
import { MemolabSkillDialog } from './components/shared/MemolabSkill';
import { NotesPanel, type NotesControls } from './components/notes/NotesPanel';
import MemoSidebar from './components/MemoSidebar';
import {
  StorageUploadsProvider,
  StorageUploadManager,
  useStorageUploads,
} from './components/storage/StorageUploads';
import { Button } from './components/ui/button';

const HomePage = lazy(() => import('./components/public/HomePage'));
const DemoEditorPage = lazy(() => import('./components/public/DemoEditorPage'));
const FeaturesPage = lazy(() => import('./components/public/FeaturesPage'));
const AboutPage = lazy(() => import('./components/public/AboutPage'));
const DocsPage = lazy(() => import('./components/public/DocsPage'));
const FeatureDocsPage = lazy(() => import('./components/public/FeatureDocsPage'));
const LoginPage = lazy(() => import('./components/auth/LoginPage'));
const SettingsPage = lazy(() => import('./components/settings/SettingsPage'));
const PublicIndexPage = lazy(() => import('./components/public/PublicIndexPage'));
const PublicReaderPage = lazy(() => import('./components/public/PublicReaderPage'));
const StoragePanel = lazy(() => import('./components/storage/StoragePanel'));
const StorageSharePage = lazy(() => import('./components/storage/StorageSharePage'));

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { loading, authenticated, user } = useAuth();
  const location = useLocation();
  if (loading) return <AppLoadingScreen />;
  if (!authenticated) {
    const target = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?returnTo=${encodeURIComponent(target)}`} replace />;
  }
  return <React.Fragment key={user?.id}>{children}</React.Fragment>;
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== 'admin') {
    return <Navigate to="/notes" replace />;
  }
  return <>{children}</>;
}

function StorageUploadsAuthSync({ authenticated }: { authenticated: boolean }) {
  const { setAuthorized } = useStorageUploads();
  useEffect(() => {
    setAuthorized(authenticated);
  }, [authenticated, setAuthorized]);
  return null;
}

function WorkspaceShell({
  themeSettings,
}: {
  themeSettings: ReturnType<typeof useThemeSettings>;
}) {
  const { user, authenticated, logout } = useAuth();
  const location = useLocation();

  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('memolab_sidebarOpen');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [skillDialogOpen, setSkillDialogOpen] = useState(false);
  const [notesControls, setNotesControls] = useState<NotesControls | null>(null);
  const [storageSidebarContent, setStorageSidebarContent] = useState<React.ReactNode>(null);
  const [noteHeaderHost, setNoteHeaderHost] = useState<HTMLDivElement | null>(null);
  const kernelRegistry = useMemo(() => new NoteKernelRegistry(), [user?.id]);

  useEffect(() => {
    return () => kernelRegistry.destroy();
  }, [kernelRegistry]);

  useEffect(() => {
    try {
      localStorage.setItem('memolab_sidebarOpen', String(sidebarOpen));
    } catch {
      // Ignore storage failures
    }
  }, [sidebarOpen]);

  const handleNotification = useCallback((message: string, type: 'success' | 'error') => {
    if (type === 'error') toast.error(message);
    else toast.success(message);
  }, []);

  const isNotesRoute = location.pathname === '/notes' || location.pathname.startsWith('/notes/');
  const isNotePageRoute = location.pathname.startsWith('/notes/');
  useLabDocumentTitle({
    pathname: location.pathname,
    currentMode: isNotesRoute ? 'notes' : location.pathname.startsWith('/storage') ? 'storage' : 'settings',
  });

  return (
    <StorageUploadsProvider>
      <StorageUploadsAuthSync authenticated={authenticated} />
      <div data-workspace-ready className="drawer workspace-drawer h-dvh w-full overflow-hidden bg-base-100 text-base-content">
        <input
          id="workspace-drawer"
          type="checkbox"
          className="drawer-toggle"
          checked={mobileNavOpen}
          onChange={(e) => setMobileNavOpen(e.target.checked)}
          aria-label="Toggle workspace navigation"
        />

        {/* Workspace Shell: Animated Desktop Sidebar + Main Content */}
        <div className="drawer-content flex flex-row h-full w-full min-w-0 overflow-hidden">
          <div
            className="workspace-sidebar-desktop hidden md:block shrink-0 h-full overflow-hidden"
            data-open={sidebarOpen ? 'true' : 'false'}
            aria-hidden={!sidebarOpen || undefined}
            inert={!sidebarOpen || undefined}
          >
            <MemoSidebar
              isOpen={sidebarOpen}
              onCloseMobile={() => setMobileNavOpen(false)}
              onToggleCollapse={() => setSidebarOpen(false)}
              notesControls={notesControls}
              storageSidebarContent={location.pathname.startsWith('/storage') ? storageSidebarContent : null}
              user={user}
              onLogout={logout}
            />
          </div>

          <main className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
            <header className="navbar min-h-12 h-12 px-3 gap-2 border-b border-base-300 bg-base-200/70 shrink-0">
              <div className="flex-none md:hidden">
                <label
                  htmlFor="workspace-drawer"
                  aria-label="Open navigation"
                  className="btn btn-ghost btn-square btn-sm"
                >
                  <Menu size={16} aria-hidden="true" />
                </label>
              </div>

              {!sidebarOpen && (
                <div className="ui-surface-enter hidden md:flex flex-none">
                  <button
                    type="button"
                    onClick={() => setSidebarOpen(true)}
                    aria-label="Expand sidebar"
                    title="Expand sidebar"
                    className="btn btn-ghost btn-square btn-sm"
                  >
                    <PanelLeft size={16} aria-hidden="true" />
                  </button>
                </div>
              )}

              <div
                ref={setNoteHeaderHost}
                className="flex-1 min-w-0 flex items-center"
              />

              <div className="flex-none">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSkillDialogOpen(true)}
                  title="Download /memolab-pack agent skill"
                  className="gap-1.5"
                >
                  <Download size={13} aria-hidden="true" />
                  <span className="hidden sm:inline">/memolab-pack</span>
                </Button>
              </div>
            </header>

            <div className="flex-1 min-h-0 overflow-hidden">
              <Routes>
                <Route
                  path="/notes/:noteId?"
                  element={
                    <div className="h-full">
                      <NotesPanel
                        kernelRegistry={kernelRegistry}
                        theme={themeSettings.theme}
                        onOpenSkillDialog={() => setSkillDialogOpen(true)}
                        onNotification={handleNotification}
                        onControlsChange={setNotesControls}
                        headerHost={isNotePageRoute ? noteHeaderHost : null}
                      />
                    </div>
                  }
                />
                <Route
                  path="/settings"
                  element={
                    <Suspense fallback={<AppLoadingScreen />}>
                      <SettingsPage themeSettings={themeSettings} />
                    </Suspense>
                  }
                />
                <Route
                  path="/storage/*"
                  element={
                    <RequireAdmin>
                      <Suspense fallback={<AppLoadingScreen />}>
                        <StoragePanel onSidebarControls={setStorageSidebarContent} />
                      </Suspense>
                    </RequireAdmin>
                  }
                />
                <Route path="/" element={<Navigate to="/notes" replace />} />
                <Route path="*" element={<Navigate to="/notes" replace />} />
              </Routes>
            </div>
          </main>
        </div>

        {/* Mobile Drawer Sidebar (always mounted so DaisyUI drawer slide transitions smoothly) */}
        <div className="drawer-side z-50 h-full md:hidden">
          <label
            htmlFor="workspace-drawer"
            aria-label="Close sidebar"
            className="drawer-overlay"
          />
          <MemoSidebar
            isOpen={mobileNavOpen}
            onCloseMobile={() => setMobileNavOpen(false)}
            onToggleCollapse={() => setMobileNavOpen(false)}
            notesControls={notesControls}
            storageSidebarContent={location.pathname.startsWith('/storage') ? storageSidebarContent : null}
            user={user}
            onLogout={logout}
          />
        </div>

        <MemolabSkillDialog open={skillDialogOpen} onOpenChange={setSkillDialogOpen} />
        <StorageUploadManager />
      </div>
    </StorageUploadsProvider>
  );
}

export default function App() {
  const themeSettings = useThemeSettings();

  return (
    <Suspense fallback={<AppLoadingScreen />}>
      <Routes>
        <Route path="/" element={<HomePage themeSettings={themeSettings} />} />
        <Route path="/features" element={<FeaturesPage themeSettings={themeSettings} />} />
        <Route path="/about" element={<AboutPage themeSettings={themeSettings} />} />
        <Route path="/docs" element={<DocsPage themeSettings={themeSettings} />} />
        <Route path="/docs/guide" element={<FeatureDocsPage themeSettings={themeSettings} />} />
        <Route path="/login" element={<LoginPage key="login" themeSettings={themeSettings} />} />
        <Route path="/register" element={<LoginPage key="register" mode="register" themeSettings={themeSettings} />} />
        <Route path="/demo" element={<DemoEditorPage themeSettings={themeSettings} />} />
        <Route
          path="/p"
          element={
            PUBLIC_SITE_FEATURES.showPublicMemos ? (
              <PublicIndexPage themeSettings={themeSettings} />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route path="/p/:username/:slug/linked/:linkedId" element={<PublicReaderPage themeSettings={themeSettings} />} />
        <Route path="/p/:username/:slug" element={<PublicReaderPage themeSettings={themeSettings} />} />
        <Route path="/p/:slug/linked/:linkedId" element={<PublicReaderPage themeSettings={themeSettings} />} />
        <Route path="/p/:slug" element={<PublicReaderPage themeSettings={themeSettings} />} />
        <Route path="/storage-share/:token" element={<StorageSharePage />} />
        <Route
          path="/*"
          element={
            <RequireAuth>
              <WorkspaceShell themeSettings={themeSettings} />
            </RequireAuth>
          }
        />
      </Routes>
    </Suspense>
  );
}
