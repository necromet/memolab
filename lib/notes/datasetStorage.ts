export interface DatasetStorageSource {
  artifactId: string;
  versionId: string;
}

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function isDatasetStorageSource(value: unknown): value is DatasetStorageSource {
  if (!value || typeof value !== 'object') return false;
  const { artifactId, versionId } = value as Partial<DatasetStorageSource>;
  return typeof artifactId === 'string' && uuid.test(artifactId) &&
    typeof versionId === 'string' && uuid.test(versionId);
}

export const datasetSourceCacheVersion = ({ versionId }: DatasetStorageSource) => `storage-${versionId.toLowerCase()}`;

export const isDelimitedDataset = (filename: string) => /\.(csv|tsv)$/i.test(filename);
export const isDelimitedStorageMime = (mime: string) => mime === 'text/csv' || mime === 'text/tab-separated-values';
export const isParquetDataset = (filename: string) => /\.(parquet|pq)$/i.test(filename);
export const PARQUET_STORAGE_MIME = 'application/vnd.apache.parquet';

export const isStorageAnalysisDataset = (filename: string) => isDelimitedDataset(filename) || isParquetDataset(filename);

export const noteArtifactVersionPath = (noteId: string, { artifactId, versionId }: DatasetStorageSource) =>
  `/api/notes/${encodeURIComponent(noteId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(versionId)}`;
