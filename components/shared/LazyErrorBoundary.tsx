import { Component, Suspense, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

export class LazyErrorBoundary extends Component<
  { children: ReactNode; fallbackMessage?: string; onRetry?: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  handleRetry = () => {
    if (this.props.onRetry) {
      this.setState({ hasError: false });
      this.props.onRetry();
    } else {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center space-y-3">
          <p className="text-sm font-medium" style={{ color: 'var(--semantic-danger)' }}>
            {this.props.fallbackMessage || 'Failed to load editor components.'}
          </p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--bg-200)] hover:bg-[var(--bg-300)] cursor-pointer"
            style={{ border: '1px solid var(--border-300)' }}
          >
            <RefreshCw size={13} />
            <span>Retry</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}


export function LazyDialog({ children }: { children: ReactNode }) {
  return (
    <LazyErrorBoundary fallbackMessage="Could not load the workflow dialog.">
      <Suspense fallback={<p role="status" className="fixed right-4 bottom-4 z-50 rounded-lg bg-[var(--bg-200)] px-3 py-2 text-xs">Loading workflow dialog…</p>}>
        {children}
      </Suspense>
    </LazyErrorBoundary>
  );
}
