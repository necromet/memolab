import { formatStorageBytes, type StorageFile } from './contracts';
export interface DocumentCapabilities { maxUploadBytes: number; extensions: string[] }
export function documentFileReason(file: Pick<StorageFile, 'name' | 'size' | 'ownerDomain'>, capability?: DocumentCapabilities): string | undefined {
  if (!capability) return 'Destination capabilities are unavailable. Refresh and try again.';
  if (!capability.extensions.includes(file.name.split('.').pop()?.toLowerCase() || '')) return 'This format cannot be parsed by the destination.';
  if (file.size > capability.maxUploadBytes) return `Exceeds the destination limit of ${formatStorageBytes(capability.maxUploadBytes)}.`;
}
