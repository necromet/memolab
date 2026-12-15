import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ArrowLeft,
  Check,
  Database,
  HardDrive,
  Lock,
  Palette,
  Plus,
  RefreshCw,
  Server,
  Shield,
  Trash2,
} from 'lucide-react';
import {
  DAISY_THEMES,
  FONT_FAMILY_MAP,
  FONT_SIZE_MAP,
  type DesignSystem,
  type useThemeSettings,
} from '../../hooks/useThemeSettings';
import { useAuth } from '../../hooks/useAuth';
import {
  deleteDbConnection,
  getDbConnections,
  saveDbConnection,
  updateDbConnection,
} from '../../services/apiDatabaseAdapter';
import {
  listDataProjects,
} from '../../services/dataProjectsService';
import type { DataProject, DatabaseConnection, DatabaseConnectionInput } from '../../types';
import DatabaseConnectForm from '../DatabaseConnectForm';
import { DataProjectCreateDialog } from '../database/DataProjectCreateDialog';
import { MemolabSkillCard } from '../shared/MemolabSkill';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Fieldset } from '../ui/label';
import { SelectField, SelectOption } from '../ui/select-field';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { cn } from '../../lib/utils';

const RECOMMENDED_THEMES = DAISY_THEMES.filter((t) => t.group === 'recommended');
const BUILTIN_THEMES = DAISY_THEMES.filter((t) => t.group === 'builtin');

interface SettingsPageProps {
  themeSettings: ReturnType<typeof useThemeSettings>;
}

interface SystemStatus {
  storage: { enabled: boolean; backend?: string; maxUploadBytes: number; userQuotaBytes?: number; userMaxUploadBytes?: number };
  externalDatasets?: { enabled: boolean; allowedHosts: string[] | null; maxBytes: number };
  dataProjects: { enabled: boolean };
  dashboards: { enabled: boolean };
  auth: { allowRegistration: boolean; oauthProviders?: string[]; oauthSignupAllowed?: boolean };
}

interface QuotaSummary {
  role: 'admin' | 'member';
  notes: { used: number; limit: number | null };
  images: { usedBytes: number; limitBytes: number | null };
  storage: { enabled: boolean; usedBytes: number; reservedBytes: number; quotaBytes: number; maxUploadBytes: number };
}

interface ModeratedPublication {
  id: string;
  title: string;
  slug: string | null;
  publishedAt: string | null;
  canonicalPath: string | null;
  authorUsername: string;
  authorDisplayName: string;
}

function formatMiB(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb < 0.1 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
}

export default function SettingsPage({ themeSettings }: SettingsPageProps) {
  const { user, changePassword } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [sysStatus, setSysStatus] = useState<SystemStatus | null>(null);
  const [quota, setQuota] = useState<QuotaSummary | null>(null);
  const [publications, setPublications] = useState<ModeratedPublication[]>([]);
  const [moderatingId, setModeratingId] = useState<string | null>(null);

  const [connections, setConnections] = useState<DatabaseConnection[]>([]);
  const [dbFormOpen, setDbFormOpen] = useState(false);
  const [editingConn, setEditingConn] = useState<DatabaseConnection | null>(null);
  const [dbSaving, setDbSaving] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);

  const [dataProjects, setDataProjects] = useState<DataProject[]>([]);
  const [dpCreateOpen, setDpCreateOpen] = useState(false);

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [statusRes, quotaRes] = await Promise.all([
        fetch('/api/settings/status', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.json()),
        fetch('/api/notes/quota', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.ok ? r.json() : null).catch(() => null),
      ]);
      setSysStatus(statusRes);
      if (quotaRes) setQuota(quotaRes);

      if (isAdmin) {
        const [conns, pubs] = await Promise.all([
          getDbConnections().catch(() => [] as DatabaseConnection[]),
          fetch('/api/settings/admin/publications', { credentials: 'same-origin', cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : { publications: [] }))
            .then((d) => (Array.isArray(d?.publications) ? d.publications : []))
            .catch(() => [] as ModeratedPublication[]),
        ]);
        setConnections(conns);
        setPublications(pubs);

        if (statusRes?.dataProjects?.enabled) {
          const projects = await listDataProjects().catch(() => [] as DataProject[]);
          setDataProjects(projects);
        }
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load settings');
    }
  }, [isAdmin]);

  const handleModerateAction = async (pub: ModeratedPublication, action: 'unpublish' | 'delete') => {
    if (action === 'delete' && !window.confirm(`Permanently delete "${pub.title}" by @${pub.authorUsername}?`)) return;
    setModeratingId(pub.id);
    try {
      const url = action === 'unpublish'
        ? `/api/settings/admin/notes/${encodeURIComponent(pub.id)}/unpublish`
        : `/api/settings/admin/notes/${encodeURIComponent(pub.id)}`;
      const res = await fetch(url, {
        method: action === 'unpublish' ? 'POST' : 'DELETE',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Could not ${action} memo`);
      }
      setPublications((prev) => prev.filter((item) => item.id !== pub.id));
      toast.success(action === 'unpublish' ? `Unpublished "${pub.title}"` : `Deleted "${pub.title}"`);
    } catch (err: any) {
      toast.error(err?.message || `Failed to ${action} memo`);
    } finally {
      setModeratingId(null);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveDb = async (input: DatabaseConnectionInput) => {
    setDbSaving(true);
    setDbError(null);
    try {
      if (editingConn) {
        await updateDbConnection(editingConn.id, input);
        toast.success(`Updated connection "${input.name}"`);
      } else {
        await saveDbConnection(input);
        toast.success(`Added connection "${input.name}"`);
      }
      setDbFormOpen(false);
      setEditingConn(null);
      setConnections(await getDbConnections());
    } catch (err: any) {
      setDbError(err?.message || 'Failed to save connection');
    } finally {
      setDbSaving(false);
    }
  };

  const handleDeleteDb = async (conn: DatabaseConnection) => {
    try {
      await deleteDbConnection(conn.id);
      toast.success(`Removed "${conn.name}"`);
      setConnections(await getDbConnections());
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete connection');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPw.length < 8) {
      toast.error('New password must be at least 8 characters');
      return;
    }
    if (newPw !== confirmPw) {
      toast.error('New passwords do not match');
      return;
    }
    setPwBusy(true);
    try {
      await changePassword(currentPw, newPw);
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
      toast.success('Password updated');
    } catch (err: any) {
      toast.error(err?.message || 'Could not update password');
    } finally {
      setPwBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-base-200 text-base-content">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-base-300">
          <div>
            <Link
              to="/notes"
              className="ui-arrow-nudge ui-arrow-nudge-back link link-hover inline-flex items-center gap-1.5 text-xs text-base-content/70 mb-2"
            >
              <ArrowLeft size={13} className="ui-arrow-icon" aria-hidden="true" />
              <span>Back to {MEMOLAB_BRAND_NAME}</span>
            </Link>
            <h1 className="text-2xl font-bold tracking-tight">Workspace Settings</h1>
            <p className="text-xs text-base-content/70 mt-0.5">
              Appearance, MemoLab Pack skill, databases, and account security.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadAll()}
            className="gap-1.5"
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        </div>

        {/* Appearance */}
        <section className="ui-card-enter card bg-base-100 border border-base-300 shadow-sm" style={{ '--stagger-delay': '0ms' } as React.CSSProperties}>
          <div className="card-body p-6 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Palette size={17} className="text-primary" aria-hidden="true" />
                <h2 className="card-title text-base">Appearance & Typography</h2>
              </div>
              <Badge variant="outline" className="font-mono">
                {themeSettings.daisyTheme}
              </Badge>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Fieldset className="gap-1.5">
                <label className="label text-xs font-medium text-base-content/75">Color Mode</label>
                <div className="join w-full">
                  {(['dark', 'light'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => themeSettings.setTheme(mode)}
                      aria-pressed={themeSettings.theme === mode}
                      className={cn(
                        'btn btn-sm join-item flex-1 capitalize',
                        themeSettings.theme === mode ? 'btn-primary' : 'btn-outline border-base-300',
                      )}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </Fieldset>

              <Fieldset className="gap-1.5">
                <label className="label text-xs font-medium text-base-content/75">Design System</label>
                <div className="join w-full">
                  {(['memolab', 'terminal'] as DesignSystem[]).map((sys) => (
                    <button
                      key={sys}
                      type="button"
                      onClick={() => themeSettings.setDesignSystem(sys)}
                      aria-pressed={themeSettings.designSystem === sys}
                      className={cn(
                        'btn btn-sm join-item flex-1',
                        themeSettings.designSystem === sys ? 'btn-primary' : 'btn-outline border-base-300',
                      )}
                    >
                      {sys === 'memolab' ? 'Memolab' : 'Terminal'}
                    </button>
                  ))}
                </div>
              </Fieldset>

              <Fieldset className="gap-1.5">
                <label htmlFor="settings-font-family" className="label text-xs font-medium text-base-content/75">
                  Interface Font Family
                </label>
                <SelectField
                  id="settings-font-family"
                  aria-label="Interface Font Family"
                  value={themeSettings.fontFamily}
                  onValueChange={themeSettings.setFontFamily}
                  density="compact"
                  className="bg-base-100 text-xs"
                >
                  {Object.keys(FONT_FAMILY_MAP).map((key) => (
                    <SelectOption key={key} value={key}>
                      {key}
                    </SelectOption>
                  ))}
                </SelectField>
              </Fieldset>

              <Fieldset className="gap-1.5">
                <label htmlFor="settings-font-size" className="label text-xs font-medium text-base-content/75">
                  Font Scale
                </label>
                <SelectField
                  id="settings-font-size"
                  aria-label="Font Scale"
                  value={themeSettings.fontSize}
                  onValueChange={themeSettings.setFontSize}
                  density="compact"
                  className="bg-base-100 text-xs"
                >
                  {Object.entries(FONT_SIZE_MAP).map(([key, px]) => (
                    <SelectOption key={key} value={key}>
                      {key.toUpperCase()} ({px}px)
                    </SelectOption>
                  ))}
                </SelectField>
              </Fieldset>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-base-content/75">Recommended Themes</span>
                <span className="text-[11px] text-base-content/65">Live theme swatches</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {RECOMMENDED_THEMES.map((opt) => {
                  const selected = themeSettings.daisyTheme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-theme={opt.id}
                      onClick={() => themeSettings.setDaisyTheme(opt.id)}
                      aria-pressed={selected}
                      className={cn(
                        'rounded-box border bg-base-100 text-base-content p-2.5 text-left transition-[border-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer flex flex-col gap-2',
                        selected ? 'border-primary ring-2 ring-primary/40' : 'border-base-300 hover:border-base-content/30',
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold truncate">{opt.name}</span>
                        {selected && <Check size={12} className="text-primary shrink-0" aria-hidden="true" />}
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-primary" />
                        <span className="w-2.5 h-2.5 rounded-full bg-secondary" />
                        <span className="w-2.5 h-2.5 rounded-full bg-accent" />
                        <span className="w-2.5 h-2.5 rounded-full bg-neutral" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <details className="collapse collapse-arrow border border-base-300 bg-base-200/40 rounded-box">
              <summary className="collapse-title text-xs font-medium py-3 min-h-0">
                All daisyUI v5 Themes ({BUILTIN_THEMES.length})
              </summary>
              <div className="collapse-content pt-1">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                  {BUILTIN_THEMES.map((opt) => {
                    const selected = themeSettings.daisyTheme === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-theme={opt.id}
                        onClick={() => themeSettings.setDaisyTheme(opt.id)}
                        aria-pressed={selected}
                        className={cn(
                          'rounded-box border bg-base-100 text-base-content px-2.5 py-2 text-left transition-[border-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] cursor-pointer flex items-center justify-between gap-2',
                          selected ? 'border-primary ring-2 ring-primary/40' : 'border-base-300 hover:border-base-content/30',
                        )}
                      >
                        <span className="text-xs font-medium truncate">{opt.name}</span>
                        <span className="flex items-center gap-0.5 shrink-0">
                          <span className="w-2 h-2 rounded-full bg-primary" />
                          <span className="w-2 h-2 rounded-full bg-secondary" />
                          <span className="w-2 h-2 rounded-full bg-accent" />
                          <span className="w-2 h-2 rounded-full bg-neutral" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </details>
          </div>
        </section>

        {/* MemoLab Pack Agent Skill */}
        <MemolabSkillCard
          className="ui-card-enter"
          style={{ '--stagger-delay': '45ms' } as React.CSSProperties}
        />

        {/* Personal Usage & Quotas */}
        {quota && (
          <section className="ui-card-enter card bg-base-100 border border-base-300 shadow-sm" style={{ '--stagger-delay': '65ms' } as React.CSSProperties}>
            <div className="card-body p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <HardDrive size={17} className="text-primary" aria-hidden="true" />
                <h2 className="card-title text-base">Account Usage & Quotas</h2>
              </div>
              <div className="stats stats-vertical sm:stats-horizontal w-full border border-base-300 bg-base-200/40">
                <div className="stat p-4">
                  <div className="stat-title text-xs">Memos</div>
                  <div className="stat-value text-sm font-semibold mt-1">
                    {quota.notes.used}{quota.notes.limit ? ` / ${quota.notes.limit}` : ''}
                  </div>
                  <div className="stat-desc mt-1">
                    {quota.notes.limit ? 'Personal memo limit' : 'Unlimited (admin)'}
                  </div>
                </div>
                <div className="stat p-4">
                  <div className="stat-title text-xs">Uploaded Images</div>
                  <div className="stat-value text-sm font-semibold mt-1">
                    {formatMiB(quota.images.usedBytes)}{quota.images.limitBytes !== null ? ` / ${formatMiB(quota.images.limitBytes)}` : ''}
                  </div>
                  <div className="stat-desc mt-1">
                    {quota.images.limitBytes === 0 ? 'Use HTTPS image URLs' : 'Stored memo images'}
                  </div>
                </div>
                <div className="stat p-4">
                  <div className="stat-title text-xs">Dataset & File Storage</div>
                  <div className="stat-value text-sm font-semibold mt-1">
                    {!quota.storage.enabled || quota.storage.quotaBytes === 0
                      ? 'External URLs'
                      : `${formatMiB(quota.storage.usedBytes + quota.storage.reservedBytes)} / ${formatMiB(quota.storage.quotaBytes)}`}
                  </div>
                  <div className="stat-desc mt-1">
                    {!quota.storage.enabled || quota.storage.quotaBytes === 0
                      ? 'Link HTTPS CSV/Parquet URLs for zero server disk usage'
                      : `Up to ${formatMiB(quota.storage.maxUploadBytes)} per file`}
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* External PostgreSQL Connections (Admin only) */}
        {isAdmin && <section className="ui-card-enter card bg-base-100 border border-base-300 shadow-sm" style={{ '--stagger-delay': '85ms' } as React.CSSProperties}>
          <div className="card-body p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Database size={17} className="text-primary" aria-hidden="true" />
                <h2 className="card-title text-base">PostgreSQL Connections</h2>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEditingConn(null);
                  setDbError(null);
                  setDbFormOpen(true);
                }}
                className="gap-1.5"
              >
                <Plus size={14} aria-hidden="true" />
                <span>Add connection</span>
              </Button>
            </div>

            <p className="text-xs text-base-content/70">
              Connect read-only external PostgreSQL databases to query tables directly inside SQL cells and charts.
            </p>

            {connections.length === 0 ? (
              <p className="text-xs text-base-content/65 py-2">
                No saved connections yet. Add one or query local DuckDB/CSV files in any memo.
              </p>
            ) : (
              <div className="divide-y divide-base-300 rounded-box border border-base-300 bg-base-200/40">
                {connections.map((conn) => (
                  <div key={conn.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-base-content truncate">{conn.name}</div>
                      <div className="text-xs font-mono text-base-content/70 truncate">
                        {conn.user}@{conn.host}:{conn.port}/{conn.database}
                        {conn.ssl ? ' (SSL)' : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {conn.id !== 'default' && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => {
                              setEditingConn(conn);
                              setDbError(null);
                              setDbFormOpen(true);
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Delete connection ${conn.name}`}
                            onClick={() => void handleDeleteDb(conn)}
                            className="ui-icon-button text-error hover:bg-error/10"
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>}

        {/* Storage & Data Projects Status (Admin only) */}
        {isAdmin && <section className="ui-card-enter card bg-base-100 border border-base-300 shadow-sm" style={{ '--stagger-delay': '120ms' } as React.CSSProperties}>
          <div className="card-body p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Server size={17} className="text-primary" aria-hidden="true" />
                <h2 className="card-title text-base">Storage & Managed Data Projects</h2>
              </div>
              {sysStatus?.dataProjects?.enabled && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setDpCreateOpen(true)}
                  className="gap-1.5"
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>New data project</span>
                </Button>
              )}
            </div>

            <div className="stats stats-vertical sm:stats-horizontal w-full border border-base-300 bg-base-200/40">
              <div className="stat p-4">
                <div className="stat-title flex items-center gap-1.5 text-xs">
                  <HardDrive size={13} aria-hidden="true" />
                  <span>File Storage</span>
                </div>
                <div className="stat-value text-sm font-semibold mt-1">
                  {sysStatus?.storage.enabled ? `Enabled (${sysStatus.storage.backend})` : 'Local uploads'}
                </div>
                <div className="stat-desc mt-1">
                  <Link to="/storage" className="link link-primary">
                    Open Storage
                  </Link>
                </div>
              </div>

              <div className="stat p-4">
                <div className="stat-title text-xs">Managed Data Projects</div>
                <div className="stat-value text-sm font-semibold mt-1">
                  {sysStatus?.dataProjects.enabled
                    ? `${dataProjects.length} project${dataProjects.length === 1 ? '' : 's'}`
                    : 'Disabled'}
                </div>
                <div className="stat-desc mt-1">
                  {sysStatus?.dataProjects.enabled ? 'PostgreSQL schemas active' : 'Disabled in server configuration'}
                </div>
              </div>

              <div className="stat p-4">
                <div className="stat-title text-xs">Embedded Dashboards</div>
                <div className="stat-value text-sm font-semibold mt-1">
                  {sysStatus?.dashboards.enabled ? 'Enabled' : 'Disabled'}
                </div>
                <div className="stat-desc mt-1">
                  {sysStatus?.dashboards.enabled ? 'Superset / Tableau embeds ready' : 'Disabled in server configuration'}
                </div>
              </div>
            </div>

            {dataProjects.length > 0 && (
              <div className="divide-y divide-base-300 rounded-box border border-base-300 bg-base-200/40">
                {dataProjects.map((proj) => (
                  <div key={proj.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-medium text-base-content">{proj.displayName}</span>
                      {proj.description && (
                        <span className="ml-2 text-base-content/70">{proj.description}</span>
                      )}
                    </div>
                    <Badge variant="secondary" className="font-mono text-[11px]">
                      {proj.provisioningState}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>}

        {/* Admin Published Memos Moderation */}
        {isAdmin && (
          <section className="ui-card-enter card bg-base-100 border border-base-300 shadow-sm" style={{ '--stagger-delay': '135ms' } as React.CSSProperties}>
            <div className="card-body p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Shield size={17} className="text-primary" aria-hidden="true" />
                  <h2 className="card-title text-base">Published Memos Moderation</h2>
                </div>
                <Badge variant="outline" className="font-mono text-xs">
                  {publications.length} published
                </Badge>
              </div>
              {publications.length === 0 ? (
                <p className="text-xs text-base-content/65">No published memos on this instance.</p>
              ) : (
                <div className="divide-y divide-base-300 rounded-box border border-base-300 bg-base-200/40 max-h-72 overflow-y-auto">
                  {publications.map((pub) => (
                    <div key={pub.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        {pub.canonicalPath ? (
                          <Link to={pub.canonicalPath} className="font-medium text-base-content link link-hover truncate block">
                            {pub.title || 'Untitled'}
                          </Link>
                        ) : (
                          <span className="font-medium text-base-content truncate block">{pub.title || 'Untitled'}</span>
                        )}
                        <span className="font-mono text-[11px] text-base-content/65">
                          @{pub.authorUsername}{pub.canonicalPath ? ` · ${pub.canonicalPath}` : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={moderatingId === pub.id}
                          onClick={() => void handleModerateAction(pub, 'unpublish')}
                        >
                          Unpublish
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={moderatingId === pub.id}
                          aria-label={`Delete ${pub.title || 'Untitled'}`}
                          onClick={() => void handleModerateAction(pub, 'delete')}
                          className="text-error hover:bg-error/10"
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Account & Security */}
        <section className="ui-card-enter card bg-base-100 border border-base-300 shadow-sm" style={{ '--stagger-delay': '150ms' } as React.CSSProperties}>
          <div className="card-body p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Shield size={17} className="text-primary" aria-hidden="true" />
              <h2 className="card-title text-base">Account & Security</h2>
            </div>

            {user && (
              <p className="text-xs text-base-content/75">
                Signed in as <strong className="text-base-content">{user.displayName}</strong>{' '}
                <span className="font-mono text-base-content/70">(@{user.username}, {user.role})</span>.
              </p>
            )}

            {user?.hasPassword === false ? (
              <p className="text-xs text-base-content/70">
                Your account signs in with OAuth (GitHub or Google). Password login is not enabled for this account.
              </p>
            ) : (
            <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <Fieldset className="gap-1">
                <label htmlFor="settings-cur-pw" className="label text-xs font-medium text-base-content/75">
                  Current password
                </label>
                <Input
                  id="settings-cur-pw"
                  type="password"
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  required
                  disabled={pwBusy}
                  className="input-sm text-xs"
                />
              </Fieldset>
              <Fieldset className="gap-1">
                <label htmlFor="settings-new-pw" className="label text-xs font-medium text-base-content/75">
                  New password
                </label>
                <Input
                  id="settings-new-pw"
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  required
                  minLength={8}
                  disabled={pwBusy}
                  className="input-sm text-xs"
                />
              </Fieldset>
              <Fieldset className="gap-1">
                <label htmlFor="settings-confirm-pw" className="label text-xs font-medium text-base-content/75">
                  Confirm password
                </label>
                <Input
                  id="settings-confirm-pw"
                  type="password"
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  required
                  minLength={8}
                  disabled={pwBusy}
                  className="input-sm text-xs"
                />
              </Fieldset>
              <div className="sm:col-span-3">
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={pwBusy || !currentPw || newPw.length < 8}
                  className="gap-1.5"
                >
                  <Lock size={13} aria-hidden="true" />
                  <span>{pwBusy ? 'Updating…' : 'Update password'}</span>
                </Button>
              </div>
            </form>
            )}
          </div>
        </section>
      </div>

      <DatabaseConnectForm
        isOpen={dbFormOpen}
        onClose={() => {
          setDbFormOpen(false);
          setEditingConn(null);
        }}
        onSave={handleSaveDb}
        initialData={editingConn || undefined}
        isSaving={dbSaving}
        saveError={dbError}
        onClearSaveError={() => setDbError(null)}
      />

      <DataProjectCreateDialog
        open={dpCreateOpen}
        onClose={() => setDpCreateOpen(false)}
        onCreated={(project) => {
          setDataProjects((prev) => [project, ...prev]);
          setDpCreateOpen(false);
          toast.success(`Created data project "${project.displayName}"`);
        }}
      />
    </div>
  );
}
