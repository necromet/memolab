import { loadEnvironment } from './lib/environment';

loadEnvironment();

const { runAllMigrations } = await import('./db');
const { pool } = await import('./db/pg');

try {
  await runAllMigrations();
  console.log('[migrate] All Memolab database migrations complete.');
} catch (error: any) {
  console.error('[migrate] Migration failed:', error?.message || error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
