import { z } from 'zod';

export const storageId = z.string().regex(/^[\w-]{1,100}$/);
export const storageName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine(
    (v) => !/[\x00-\x1f/\\]/.test(v) && !['.', '..'].includes(v),
    'Use a name without path separators',
  );
export const targetSchema = z.object({
  kind: z.enum(['file', 'folder']),
  id: storageId,
});
export const operationSchema = z.object({
  action: z.enum(['trash', 'restore', 'delete']),
  targets: z.array(targetSchema).min(1).max(200),
  destinationId: storageId.nullable().optional(),
  idempotencyKey: storageId,
});
export const uploadSchema = z.object({
  name: storageName,
  size: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  mime: z.string().max(200).default('application/octet-stream'),
  folderId: storageId.nullable().default(null),
  idempotencyKey: storageId,
});
export type StorageTarget = z.infer<typeof targetSchema>;
export interface StorageFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  folderId: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
  trashedAt: string | null;
  contentUrl: string;
  thumbnailUrl?: string;
  ownerDomain?: 'storage' | 'rag' | 'agent' | 'notes' | 'database';
  ownerId?: string;
  ownerVersionId?: string;
}
export interface StorageFolder {
  id: string;
  name: string;
  parentId: string | null;
  color: string;
  revision: number;
  trashedAt: string | null;
}
export interface StorageProject {
  id: string;
  name: string;
  description: string;
  color: string;
  revision: number;
  ownerDomain?: 'rag' | 'agent' | 'notes';
  ownerId?: string;
}
export interface StorageUsage {
  usedBytes: number;
  reservedBytes: number;
  quotaBytes: number;
  fileCount: number;
  noteArtifactBytes?: number;
}
export interface StorageUpload {
  id: string;
  state: string;
  fileId: string | null;
  error: string | null;
  receivedBytes: number;
  size: number;
}
export interface StorageShare {
  id: string;
  file_id: string | null;
  folder_id: string | null;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}
export interface StorageStatus {
  enabled: boolean;
  schema: boolean;
  worker: boolean;
  backend?: string;
  maxUploadBytes?: number;
  error?: string;
}
export const formatStorageBytes = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 ** 2
      ? `${(n / 1024).toFixed(1)} KiB`
      : n < 1024 ** 3
        ? `${(n / 1024 ** 2).toFixed(1)} MiB`
        : `${(n / 1024 ** 3).toFixed(1)} GiB`;
