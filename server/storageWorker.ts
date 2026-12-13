import './lib/loadEnv';

if (process.argv.includes('--if-enabled') && process.env.STORAGE_ENABLED !== 'true') {
  console.log('[storage] Worker skipped (Storage is disabled)');
} else {
  const { pool } = await import('./db/pg');
  const controller = new AbortController();
  process.once('SIGTERM', () => controller.abort());
  process.once('SIGINT', () => controller.abort());
  try {
    const { requireStorage } = await import('./db/storage');
    await requireStorage();
    const { runStorageWorker } = await import('./services/storage/worker');
    console.log('[storage] Worker started');
    await runStorageWorker(controller.signal);
  } catch (e: any) {
    console.error('[storage] Worker stopped:', e.code || 'unavailable');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
