import { MemoLogo } from './MemoLogo';

export function AppLoadingScreen() {
  return (
    <div
      role="status"
      aria-label="Loading Memolab"
      data-route-loading
      className="grid min-h-screen place-items-center bg-base-100"
    >
      <MemoLogo height={52} decorative />
    </div>
  );
}
