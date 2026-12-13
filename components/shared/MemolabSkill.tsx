import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderArchive,
  Package,
  Terminal,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Badge } from '../ui/badge';
import { cn } from '../../lib/utils';

export const MEMOLAB_SKILL_ZIP_URL = '/api/public/skills/memolab-pack.zip';
export const MEMOLAB_SKILL_MD_URL = '/api/public/skills/memolab-pack/SKILL.md';
export const MEMOLAB_SKILL_META_URL = '/api/public/skills/memolab-pack';

interface SkillMetadata {
  id: string;
  name: string;
  slashCommand: string;
  description: string;
  fileCount: number;
  totalBytes: number;
  zipBytes: number;
  downloadUrl: string;
  skillMdUrl: string;
  files: Array<{ path: string; size: number }>;
}

const INSTALL_TARGETS = [
  {
    id: 'antigravity',
    label: 'Antigravity',
    dir: '~/.gemini/config/skills',
    note: 'Global Antigravity / Gemini skills directory',
  },
  {
    id: 'claude',
    label: 'Claude Code',
    dir: '~/.claude/skills',
    note: 'Global Claude Code skills directory',
  },
  {
    id: 'project',
    label: 'Repo (.agents)',
    dir: '.agents/skills',
    note: 'Project-local skill shared with your team',
  },
  {
    id: 'codex',
    label: 'Codex / Cursor',
    dir: '~/.agents/skills',
    note: 'Standard cross-agent skills directory',
  },
] as const;

type InstallTargetId = (typeof INSTALL_TARGETS)[number]['id'];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 100 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
}

function useSkillMetadata(enabled = true) {
  const [meta, setMeta] = useState<SkillMetadata | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch(MEMOLAB_SKILL_META_URL, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && !controller.signal.aborted) setMeta(data);
      })
      .catch(() => {
        // Fallback to static copy if metadata request fails
      });
    return () => controller.abort();
  }, [enabled]);

  return meta;
}

function CopyButton({ text, label = 'Copy command' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success('Copied to clipboard');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Could not copy to clipboard');
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={label}
      className="btn btn-ghost btn-xs gap-1 shrink-0"
    >
      {copied ? <Check size={12} className="text-success" aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

function SkillInstallInstructions({ meta, compact = false }: { meta: SkillMetadata | null; compact?: boolean }) {
  const [target, setTarget] = useState<InstallTargetId>('antigravity');
  const activeTarget = INSTALL_TARGETS.find((item) => item.id === target) ?? INSTALL_TARGETS[0];
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3101';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={MEMOLAB_SKILL_ZIP_URL}
          download="memolab-pack.zip"
          className="btn btn-primary btn-sm gap-1.5"
        >
          <Download size={14} aria-hidden="true" />
          <span>Download memolab-pack.zip</span>
          {meta && (
            <span className="font-mono text-[11px] opacity-85">
              ({formatBytes(meta.zipBytes)})
            </span>
          )}
        </a>
        <a
          href={MEMOLAB_SKILL_MD_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-outline border-base-300 btn-sm gap-1.5"
        >
          <FileCode2 size={14} aria-hidden="true" />
          <span>View SKILL.md</span>
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      </div>

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-base-content/75 flex items-center gap-1.5">
            <Terminal size={13} className="text-primary" aria-hidden="true" />
            <span>Install into your coding agent</span>
          </span>
          <div role="tablist" aria-label="Agent skill install target" className="tabs tabs-box tabs-xs">
            {INSTALL_TARGETS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={target === item.id}
                onClick={() => setTarget(item.id)}
                className={cn('tab text-[11px] font-medium', target === item.id && 'tab-active')}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid">
          {INSTALL_TARGETS.map((item) => {
            const active = item.id === activeTarget.id;
            const itemUnzipCmd = `mkdir -p ${item.dir} && unzip -o ~/Downloads/memolab-pack.zip -d ${item.dir}`;
            const itemCurlCmd = `mkdir -p ${item.dir} && curl -fsSL ${origin}${MEMOLAB_SKILL_ZIP_URL} -o /tmp/memolab-pack.zip && unzip -o /tmp/memolab-pack.zip -d ${item.dir}`;
            return (
              <div
                key={item.id}
                aria-hidden={!active || undefined}
                inert={!active || undefined}
                className={cn(
                  'col-start-1 row-start-1 min-w-0 space-y-2.5',
                  !active && 'invisible pointer-events-none select-none',
                )}
              >
                <div className="rounded-box border border-base-300 bg-base-200/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-base-content/70">
                    <span>{item.note} · after downloading zip</span>
                    <CopyButton text={itemUnzipCmd} label="Copy unzip command" />
                  </div>
                  <pre className="text-xs font-mono overflow-x-auto text-base-content leading-relaxed">
                    <code>{itemUnzipCmd}</code>
                  </pre>
                </div>

                {!compact && (
                  <div className="rounded-box border border-base-300 bg-base-200/35 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-base-content/70">
                      <span>Or download &amp; install in one command</span>
                      <CopyButton text={itemCurlCmd} label="Copy curl install command" />
                    </div>
                    <pre className="text-xs font-mono overflow-x-auto text-base-content leading-relaxed">
                      <code>{itemCurlCmd}</code>
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <ol className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <li className="rounded-box border border-base-300 bg-base-200/35 p-3 space-y-1">
          <div className="font-mono text-[11px] font-semibold text-primary">1. Invoke skill</div>
          <p className="text-base-content/75 leading-relaxed">
            Run <code className="font-mono text-base-content">/memolab-pack</code> inside any codebase with your preferred AI agent.
          </p>
        </li>
        <li className="rounded-box border border-base-300 bg-base-200/35 p-3 space-y-1">
          <div className="font-mono text-[11px] font-semibold text-primary">2. Stage assets</div>
          <p className="text-base-content/75 leading-relaxed">
            Your agent exports a self-contained folder with native SQL, Pyodide, charts, datasets, and validated HTML.
          </p>
        </li>
        <li className="rounded-box border border-base-300 bg-base-200/35 p-3 space-y-1">
          <div className="font-mono text-[11px] font-semibold text-primary">3. Paste or import</div>
          <p className="text-base-content/75 leading-relaxed">
            Copy from <code className="font-mono text-base-content">00-COPY-TO-MEMOLAB.html</code> and paste, or use <strong>Import portfolio draft</strong>.
          </p>
        </li>
      </ol>

      {meta && meta.files.length > 0 && (
        <details className="collapse collapse-arrow border border-base-300 bg-base-200/35 rounded-box">
          <summary className="collapse-title text-xs font-medium py-2.5 min-h-0 flex items-center gap-2">
            <FolderArchive size={13} className="text-primary shrink-0" aria-hidden="true" />
            <span>
              Included skill files ({meta.fileCount} files · {formatBytes(meta.totalBytes)} unpacked)
            </span>
          </summary>
          <div className="collapse-content pt-1">
            <ul className="divide-y divide-base-300/70 text-xs font-mono">
              {meta.files.map((file) => (
                <li key={file.path} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="truncate text-base-content/85">{file.path}</span>
                  <span className="text-base-content/60 shrink-0 tabular-nums">{formatBytes(file.size)}</span>
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}
    </div>
  );
}

export function MemolabSkillCard({
  className,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  const meta = useSkillMetadata(true);

  return (
    <section
      className={cn('card bg-base-100 border border-base-300 shadow-sm', className)}
      style={style}
    >
      <div className="card-body p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Package size={17} className="text-primary" aria-hidden="true" />
            <h2 className="card-title text-base">MemoLab Pack Skill</h2>
          </div>
          <Badge variant="outline" className="font-mono text-xs">
            /memolab-pack
          </Badge>
        </div>

        <p className="text-xs sm:text-sm text-base-content/75 leading-relaxed">
          Use your own AI coding agent (Antigravity, Claude Code, Cursor, or Codex) to package any codebase or project into a native MemoLab bundle with DuckDB SQL cells, Pyodide Python, all 13 BI charts, KPIs, wide layouts, content tabs, and staged datasets.
        </p>

        <SkillInstallInstructions meta={meta} />
      </div>
    </section>
  );
}

export function MemolabSkillDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const meta = useSkillMetadata(open);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[88dvh] flex flex-col gap-0 p-0 overflow-hidden bg-base-100 text-base-content">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-base-300 text-left">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Package size={17} className="text-primary shrink-0" aria-hidden="true" />
            <span>Download MemoLab Pack Skill</span>
            <span className="badge badge-outline badge-sm font-mono border-base-300 ml-1">
              /memolab-pack
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs text-base-content/70 pt-1">
            Turn any codebase or analysis into a copy-paste and drag-and-drop ready MemoLab document using your own coding agent.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
          <SkillInstallInstructions meta={meta} compact />
        </div>
      </DialogContent>
    </Dialog>
  );
}
