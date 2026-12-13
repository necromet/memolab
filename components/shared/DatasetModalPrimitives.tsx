import React, { useId, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Info, Upload } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MathCurveLoader } from '@/components/ui/math-curve-loader';

export function formatCompactFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function getFileFormatBadge(filename: string): string | null {
  const match = String(filename || '').trim().match(/\.([a-z0-9]{1,10})$/i);
  if (!match) return null;
  const ext = match[1].toUpperCase();
  if (ext === 'PQ') return 'PARQUET';
  return ext;
}

interface DatasetDropzoneProps {
  onFile: (file: File) => void;
  title: string;
  subtitle?: string;
  formats?: string[];
  accept?: string;
  disabled?: boolean;
  inputTestId?: string;
  inputLabel?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Shared accessible drag-and-drop + click file selector used across dataset import modals.
 * Keeps a visually hidden native `<input type="file">` with `aria-label` and `data-testid`
 * so keyboard navigation, assistive tech, and Playwright `setInputFiles` work identically.
 */
export function DatasetDropzone({
  onFile,
  title,
  subtitle,
  formats,
  accept,
  disabled = false,
  inputTestId,
  inputLabel = 'Local file',
  compact = false,
  className,
}: DatasetDropzoneProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);

  const openPicker = () => {
    if (!disabled) inputRef.current?.click();
  };

  return (
    <div className={cn('relative', className)}>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        aria-label={inputLabel}
        data-testid={inputTestId}
        accept={accept}
        disabled={disabled}
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) onFile(file);
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={openPicker}
        onDragEnter={(event) => {
          if (disabled) return;
          event.preventDefault();
          event.stopPropagation();
          dragDepthRef.current += 1;
          setIsDragging(true);
        }}
        onDragOver={(event) => {
          if (disabled) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onDragLeave={(event) => {
          if (disabled) return;
          event.preventDefault();
          event.stopPropagation();
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) setIsDragging(false);
        }}
        onDrop={(event) => {
          if (disabled) return;
          event.preventDefault();
          event.stopPropagation();
          dragDepthRef.current = 0;
          setIsDragging(false);
          const file = event.dataTransfer.files?.[0];
          if (file) onFile(file);
        }}
        className={cn(
          'group flex w-full flex-col items-center justify-center rounded-box border border-dashed text-center transition-[border-color,background-color,transform] duration-150 ease-out motion-reduce:transition-none',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-base-100',
          compact ? 'gap-2 px-4 py-4' : 'gap-2.5 px-5 py-6',
          disabled
            ? 'cursor-not-allowed opacity-55 border-base-300 bg-base-200'
            : isDragging
              ? 'cursor-copy border-primary bg-primary/10'
              : 'cursor-pointer border-base-300 bg-base-200 hover:border-base-content/30 hover:bg-base-300/60 active:scale-[0.99] motion-reduce:active:scale-100',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'inline-flex items-center justify-center rounded-field border border-base-300 bg-base-100 text-primary transition-transform duration-150 ease-out motion-reduce:transition-none',
            compact ? 'h-8 w-8' : 'h-10 w-10',
            isDragging ? 'scale-105' : 'group-hover:scale-[1.03]',
          )}
        >
          <Upload size={compact ? 16 : 18} />
        </span>

        <div className="space-y-1 max-w-full">
          <p className="text-sm font-medium leading-snug text-base-content [overflow-wrap:anywhere]">
            {isDragging ? 'Drop file to import' : title}
          </p>
          {subtitle && (
            <p className="text-xs leading-relaxed text-base-content/70 [overflow-wrap:anywhere]">
              {subtitle}
            </p>
          )}
        </div>

        {formats && formats.length > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
            {formats.map((fmt) => (
              <span
                key={fmt}
                className="badge badge-outline badge-xs border-base-300 bg-base-100 font-mono text-[10px] font-medium tracking-wide text-base-content/75"
              >
                {fmt}
              </span>
            ))}
          </div>
        )}
      </button>
    </div>
  );
}

interface DatasetTransferProgressProps {
  filename?: string;
  stageLabel: string;
  progress?: number | null;
  detail?: string;
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Unified progress card for uploads, Storage verification, and DuckDB parsing.
 */
export function DatasetTransferProgress({
  filename,
  stageLabel,
  progress,
  detail,
  actions,
  className,
}: DatasetTransferProgressProps) {
  const hasDeterminateProgress = typeof progress === 'number' && Number.isFinite(progress);
  const clamped = hasDeterminateProgress ? Math.max(0, Math.min(100, Math.round(progress))) : null;

  return (
    <div
      aria-busy="true"
      className={cn(
        'rounded-box border border-base-300 bg-base-200 p-3.5 space-y-2.5',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <MathCurveLoader size={16} className="shrink-0" />
          <div className="min-w-0">
            <p role="status" className="text-xs font-medium text-base-content [overflow-wrap:anywhere]">
              {filename ? `${filename} · ` : ''}
              {clamped !== null ? `Uploading ${clamped}%` : stageLabel}
            </p>
            {detail && (
              <p className="mt-0.5 font-mono text-[11px] tabular-nums text-base-content/70">
                {detail}
              </p>
            )}
          </div>
        </div>
        {clamped !== null && (
          <span className="shrink-0 font-mono text-xs font-medium tabular-nums text-base-content/75">
            {clamped}%
          </span>
        )}
      </div>

      <progress
        aria-label="Upload progress"
        value={clamped ?? undefined}
        max={100}
        className="progress progress-primary w-full h-1.5"
      />

      {actions && <div className="flex flex-wrap items-center gap-2 pt-0.5">{actions}</div>}
    </div>
  );
}

type AlertTone = 'danger' | 'warning' | 'info';

const ALERT_STYLES: Record<AlertTone, { alertClass: string; Icon: typeof AlertCircle }> = {
  danger: { alertClass: 'alert-error', Icon: AlertCircle },
  warning: { alertClass: 'alert-warning', Icon: AlertTriangle },
  info: { alertClass: 'alert-info', Icon: Info },
};

interface DatasetAlertBannerProps {
  tone: AlertTone;
  title?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  role?: 'alert' | 'status';
  className?: string;
}

/**
 * Theme-safe semantic banner built on daisyUI v5 `alert alert-soft`.
 */
export function DatasetAlertBanner({
  tone,
  title,
  children,
  actions,
  role = tone === 'danger' ? 'alert' : 'status',
  className,
}: DatasetAlertBannerProps) {
  const { alertClass, Icon } = ALERT_STYLES[tone];

  return (
    <div
      role={role}
      className={cn(
        'alert alert-soft rounded-box px-3.5 py-2.5 text-xs flex flex-col items-stretch gap-2',
        alertClass,
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <Icon size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere]">
          {title && <p className="font-semibold leading-snug">{title}</p>}
          <div className="leading-relaxed">{children}</div>
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 pl-6">{actions}</div>}
    </div>
  );
}

interface DatasetFieldSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  density?: 'compact' | 'regular';
}

/**
 * Tokenized daisyUI `<select>` preserving standard form & Playwright `.inputValue()` semantics.
 */
export const DatasetFieldSelect = React.forwardRef<HTMLSelectElement, DatasetFieldSelectProps>(
  ({ className, density = 'regular', children, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'select w-full bg-base-100 text-base-content',
        density === 'compact' ? 'select-sm text-xs' : 'select-md text-sm',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  ),
);
DatasetFieldSelect.displayName = 'DatasetFieldSelect';
