import { createHash } from 'node:crypto';
import { query, getOne } from '../../db/pg';
import { requireStorage } from '../../db/storage';
import * as repo from './repository';

export type OwnerDomain = 'rag' | 'agent' | 'notes';
export const managedId = (domain: OwnerDomain, ownerId: string) => `managed_${createHash('sha256').update(`${domain}:${ownerId}`).digest('hex').slice(0, 40)}`;

const ownerLabels = { rag: 'RAG', agent: 'Agent Lab', notes: 'Memo' };

export async function ensureManagedProject(domain: OwnerDomain, ownerId: string, name: string) {
  await requireStorage();
  return (await query(`INSERT INTO storage_projects(id,workspace_id,name,owner_domain,owner_id)
    VALUES($1,'default',$2,$3,$4) ON CONFLICT(owner_domain,owner_id) WHERE owner_domain IS NOT NULL
    DO UPDATE SET name=EXCLUDED.name,updated_at=NOW() RETURNING *`,
  [managedId(domain, ownerId), `${ownerLabels[domain]} — ${name}`.slice(0, 200), domain, ownerId])).rows[0];
}
export async function renameManagedProject(domain: OwnerDomain, ownerId: string, name: string) {
  if (process.env.STORAGE_ENABLED !== 'true') return;
  await requireStorage();
  await query('UPDATE storage_projects SET name=$3,revision=revision+1,updated_at=NOW() WHERE owner_domain=$1 AND owner_id=$2', [domain, ownerId, `${ownerLabels[domain]} — ${name}`.slice(0, 200)]);
}
export async function catalogRagOriginal(versionId: string) {
  if (process.env.STORAGE_ENABLED !== 'true') return;
  await requireStorage();
  const v = await getOne(`SELECT v.*,d.collection_id,c.name AS collection_name FROM rag_document_versions v
    JOIN rag_documents d ON d.id=v.document_id JOIN rag_collections c ON c.id=d.collection_id
    WHERE v.id=$1 AND v.source_kind='uploaded' AND v.storage_state='stored' AND d.deleted_at IS NULL`, [versionId]);
  if (!v) return;
  return repo.locked(async () => {
    const project = await ensureManagedProject('rag', v.collection_id, v.collection_name);
    let file = await getOne("SELECT * FROM storage_files WHERE owner_domain='rag' AND owner_version_id=$1", [v.id]);
    if (!file) {
      const name = await repo.uniqueName('file', v.filename, null);
      file = (await query(`INSERT INTO storage_files(id,workspace_id,name,original_name,mime,size,sha256,state,owner_domain,owner_id,owner_version_id)
        VALUES($1,'default',$2,$3,$4,$5,$6,'ready','rag',$7,$8) RETURNING *`,
      [repo.id(), name, v.filename, v.mime, v.size, v.sha256, v.collection_id, v.id])).rows[0];
      // Catalog only: RAG retains its recorded descriptor and pays its own quota.
      // No Storage object row, duplicate bytes, or Storage quota charge is created.
    }
    await query("INSERT INTO storage_project_files(workspace_id,project_id,file_id) VALUES('default',$1,$2) ON CONFLICT DO NOTHING", [project.id, file.id]);
    return { fileId: file.id, projectId: project.id };
  });
}
export async function removeRagOriginals(documentId: string) {
  if (process.env.STORAGE_ENABLED !== 'true') return;
  await requireStorage();
  await query(`UPDATE storage_files SET state='deleted',deleted_at=NOW() WHERE owner_domain='rag'
    AND owner_version_id IN(SELECT id FROM rag_document_versions WHERE document_id=$1)`, [documentId]);
}
export async function expireRagOriginal(versionId: string) {
  if (process.env.STORAGE_ENABLED !== 'true') return;
  await requireStorage();
  await query("UPDATE storage_files SET state='deleted',deleted_at=NOW() WHERE owner_domain='rag' AND owner_version_id=$1", [versionId]);
}

/** Explicit, metadata-only backfill. Never attempts to reconstruct text-only originals. */
export async function backfillManagedProjects(apply = false) {
  await requireStorage();
  const exists = await getOne("SELECT to_regclass('rag_document_versions') AS rag");
  const versions = exists?.rag ? (await query(`SELECT v.id FROM rag_document_versions v JOIN rag_documents d ON d.id=v.document_id
    WHERE v.source_kind='uploaded' AND v.storage_state='stored' AND d.deleted_at IS NULL ORDER BY v.created_at`)).rows : [];
  if (apply) for (const v of versions) await catalogRagOriginal(v.id);
  return { apply, ragOriginals: versions.length, legacyAgentOriginalsRecoverable: false };
}
