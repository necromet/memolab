import { transaction } from './pg';

type ResourceTable = 'notes';
const tables = new Set<ResourceTable>(['notes']);

/** Keep the version check and all domain writes on one locked connection. */
export async function guardedResourceSave<T>(
  table: ResourceTable,
  id: string,
  expectedUpdatedAt: unknown,
  save: () => Promise<T>,
  allowCreate = false,
): Promise<T> {
  if (!tables.has(table)) throw new Error('Unsupported saved resource');
  if (
    expectedUpdatedAt !== undefined &&
    (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt || !Number.isFinite(Date.parse(expectedUpdatedAt)))
  ) {
    throw Object.assign(new Error('A valid saved revision is required'), { status: 400 });
  }
  return transaction(async q => {
    const result = await q(
      `SELECT updated_at, updated_at = $2::timestamptz AS matches FROM ${table} WHERE id = $1 FOR UPDATE`,
      [id, expectedUpdatedAt ?? null],
    );
    if (!result.rows.length && (!allowCreate || expectedUpdatedAt !== undefined)) {
      throw Object.assign(new Error('This memo was removed. Your draft has been kept.'), {
        status: expectedUpdatedAt === undefined ? 404 : 409,
      });
    }
    if (expectedUpdatedAt !== undefined && !result.rows[0]?.matches) {
      throw Object.assign(
        new Error('The saved memo changed since this draft was loaded. Your draft has been kept; reload the saved version before merging and saving again.'),
        { status: 409 },
      );
    }
    return save();
  });
}
