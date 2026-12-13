import React, { useEffect, useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface CodeSnippetLine {
  prefix?: string;
  code: string;
  tone?: 'default' | 'primary' | 'success' | 'muted';
}

export interface CodeSnippetBlockProps {
  title?: string;
  language?: string;
  lines: CodeSnippetLine[];
  copyText?: string;
  className?: string;
}

export function CodeSnippetBlock({
  title,
  language = 'bash',
  lines,
  copyText,
  className,
}: CodeSnippetBlockProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const rawText = copyText ?? lines.map((line) => line.code).join('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawText);
      setCopied(true);
    } catch {
      // Clipboard API may be unavailable in non-HTTPS contexts
    }
  };

  return (
    <div
      className={cn(
        'rounded-box border border-[var(--border-300)] bg-base-200/80 overflow-hidden shadow-sm',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-base-300 bg-base-200">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal size={14} className="text-primary shrink-0" aria-hidden="true" />
          <span className="text-xs font-mono font-semibold uppercase tracking-wider text-base-content/75 truncate">
            {title || language}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-live="polite"
          aria-label={copied ? `Copied ${title || language} snippet` : `Copy ${title || language} snippet`}
          className="btn btn-ghost btn-sm h-8 min-h-8 px-2.5 gap-1.5 text-xs text-base-content/80 hover:text-base-content shrink-0"
        >
          {copied ? (
            <>
              <Check size={13} className="text-success" aria-hidden="true" />
              <span className="text-success">Copied</span>
            </>
          ) : (
            <>
              <Copy size={13} aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <div className="p-4 overflow-x-auto font-mono text-xs sm:text-[13px] leading-relaxed text-base-content">
        {lines.map((line, index) => {
          const toneClass =
            line.tone === 'primary'
              ? 'text-primary'
              : line.tone === 'success'
                ? 'text-success'
                : line.tone === 'muted'
                  ? 'text-base-content/65'
                  : 'text-base-content';

          return (
            <div key={`${index}-${line.code.slice(0, 24)}`} className="flex items-start gap-3 whitespace-pre">
              {line.prefix !== undefined && (
                <span className="select-none text-base-content/55 shrink-0" aria-hidden="true">
                  {line.prefix}
                </span>
              )}
              <code className={cn('font-mono', toneClass)}>{line.code}</code>
            </div>
          );
        })}
      </div>
    </div>
  );
}
