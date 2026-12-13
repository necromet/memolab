import { Router, Request, Response } from 'express';
import databaseProjectsRoutes from './databaseProjects';
import {
  closeConnectionPool,
  createDatabaseConnection,
  deleteDatabaseConnection,
  executeReadOnlyQuery,
  findDatabaseConnection,
  getConnectionPool,
  listDatabaseConnections,
  sanitizeDatabaseError,
  testDatabaseConnection,
  updateDatabaseConnection,
  validateReadOnlySql,
} from '../services/databaseConnectionService.js';

const router = Router();

function errorStatus(error: any, fallback = 500): number {
  const status = Number(error?.status);
  return Number.isInteger(status) && status >= 400 && status < 600 ? status : fallback;
}

router.use('/projects', databaseProjectsRoutes);

router.get('/connections', async (_req: Request, res: Response) => {
  try {
    const connections = await listDatabaseConnections();
    res.json({ connections });
  } catch (error: any) {
    console.error('[database/connections] Error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

router.get('/connections/:id', async (req: Request, res: Response) => {
  try {
    const connection = await findDatabaseConnection(String(req.params.id));
    if (!connection) {
      res.status(404).json({ error: 'Connection not found' });
      return;
    }
    res.json({ connection });
  } catch (error: any) {
    console.error('[database/connections/:id] Error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

router.post('/connections', async (req: Request, res: Response) => {
  try {
    const { name, host, port, database, user, password, ssl } = req.body;
    if (!name || !host || !database || !user || !password) {
      res.status(400).json({ error: 'Missing required fields: name, host, database, user, password' });
      return;
    }
    const id = await createDatabaseConnection({ name, host, port, database, user, password, ssl });
    res.json({ id });
  } catch (error: any) {
    console.error('[database/connections POST] Error:', error.message);
    res.status(errorStatus(error)).json({ error: sanitizeDatabaseError(error) });
  }
});

router.put('/connections/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (id === 'default') return res.status(400).json({ error: 'The default connection is configured on the server' });
    if (!await updateDatabaseConnection(id, req.body)) return res.status(404).json({ error: 'Connection not found' });
    res.json({ success: true });
  } catch (error: any) {
    console.error('[database/connections/:id PUT] Error:', error.message);
    res.status(errorStatus(error)).json({ error: sanitizeDatabaseError(error) });
  }
});

router.delete('/connections/:id', async (req: Request, res: Response) => {
  try {
    await deleteDatabaseConnection(String(req.params.id));
    res.json({ success: true });
  } catch (error: any) {
    console.error('[database/connections/:id DELETE] Error:', error.message);
    res.status(errorStatus(error)).json({ error: sanitizeDatabaseError(error) });
  }
});

router.post('/test', async (req: Request, res: Response) => {
  try {
    const { host, port, database, user, password, ssl } = req.body;
    if (!host || !database || !user || !password) {
      res.status(400).json({ error: 'Missing required fields' });
      return;
    }
    const version = await testDatabaseConnection({ host, port, database, user, password, ssl });
    res.json({ success: true, version });
  } catch (error: any) {
    console.error('[database/test] Error:', error.message);
    res.json({ success: false, error: sanitizeDatabaseError(error) });
  }
});

router.post('/schema', async (req: Request, res: Response) => {
  try {
    const { connectionId } = req.body;
    if (!connectionId) {
      res.status(400).json({ error: 'Missing connectionId' });
      return;
    }
    const pool = await getConnectionPool(connectionId);
    if (!pool) {
      res.status(404).json({ error: 'Connection not found' });
      return;
    }
    const [schemasResult, tablesResult, rowCountsResult, fkResult, colsResult] = await Promise.all([
      pool.query(
        `SELECT schema_name FROM information_schema.schemata
         WHERE schema_name NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
         ORDER BY schema_name`
      ),
      pool.query(
        `SELECT t.table_schema, t.table_name, t.table_type
         FROM information_schema.tables t
         WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
         ORDER BY t.table_schema, t.table_name`
      ),
      pool.query(`SELECT schemaname, relname, n_live_tup FROM pg_stat_user_tables`),
      pool.query(
        `SELECT
           ku.table_schema, ku.table_name, ku.column_name,
           ccu.table_schema AS foreign_table_schema, ccu.table_name AS foreign_table_name, ccu.column_name AS foreign_column_name
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage ku ON tc.constraint_name = ku.constraint_name AND tc.table_schema = ku.table_schema AND tc.table_name = ku.table_name
         JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
         WHERE tc.constraint_type = 'FOREIGN KEY'`
      ),
      pool.query(
        `SELECT
           c.table_schema, c.table_name, c.column_name, c.data_type, c.is_nullable, c.column_default,
           c.character_maximum_length,
           CASE WHEN pk.column_name IS NOT NULL THEN true ELSE false END AS is_primary_key
         FROM information_schema.columns c
         LEFT JOIN (
           SELECT ku.column_name, ku.table_schema, ku.table_name
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage ku ON tc.constraint_name = ku.constraint_name AND tc.table_schema = ku.table_schema AND tc.table_name = ku.table_name
           WHERE tc.constraint_type = 'PRIMARY KEY'
         ) pk ON pk.column_name = c.column_name AND pk.table_schema = c.table_schema AND pk.table_name = c.table_name
         WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
         ORDER BY c.table_schema, c.table_name, c.ordinal_position`
      ),
    ]);

    const schemas = schemasResult.rows.map((r: any) => r.schema_name);

    const rowCounts: Record<string, number> = {};
    for (const r of rowCountsResult.rows) {
      rowCounts[`${r.schemaname}.${r.relname}`] = r.n_live_tup ?? 0;
    }

    const fkMap: Record<string, { refTable: string; refColumn: string }[]> = {};
    for (const fk of fkResult.rows) {
      const key = `${fk.table_schema}.${fk.table_name}.${fk.column_name}`;
      if (!fkMap[key]) fkMap[key] = [];
      fkMap[key].push({ refTable: `${fk.foreign_table_schema}.${fk.foreign_table_name}`, refColumn: fk.foreign_column_name });
    }

    const columnsByTable = new Map<string, any[]>();
    for (const c of colsResult.rows) {
      const tableKey = `${c.table_schema}.${c.table_name}`;
      const fks = fkMap[`${tableKey}.${c.column_name}`] || [];
      let list = columnsByTable.get(tableKey);
      if (!list) {
        list = [];
        columnsByTable.set(tableKey, list);
      }
      list.push({
        name: c.column_name,
        dataType: c.data_type,
        isNullable: c.is_nullable === 'YES',
        isPrimaryKey: c.is_primary_key === true,
        columnDefault: c.column_default,
        characterMaximumLength: c.character_maximum_length,
        foreignKey: fks.length > 0 ? fks[0] : undefined,
      });
    }

    const tables = tablesResult.rows.map((t: any) => ({
      schema: t.table_schema,
      name: t.table_name,
      type: t.table_type === 'VIEW' ? 'view' : 'table',
      rowCount: rowCounts[`${t.table_schema}.${t.table_name}`] ?? null,
      columns: columnsByTable.get(`${t.table_schema}.${t.table_name}`) || [],
    }));

    res.json({ schemas, tables });
  } catch (error: any) {
    console.error('[database/schema] Error:', error.message);
    res.status(errorStatus(error)).json({ error: sanitizeDatabaseError(error) });
  }
});

router.post('/query', async (req: Request, res: Response) => {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);
  try {
    const { connectionId, sql, maxRows, timeout } = req.body;
    if (!connectionId || typeof sql !== 'string' || !sql.trim()) {
      res.status(400).json({
        columns: [],
        rows: [],
        rowCount: 0,
        executionTime: 0,
        error: 'Missing connectionId or sql',
      });
      return;
    }
    try {
      validateReadOnlySql(sql);
    } catch (error: any) {
      res.status(errorStatus(error, 400)).json({
        columns: [],
        rows: [],
        rowCount: 0,
        executionTime: 0,
        error: sanitizeDatabaseError(error),
      });
      return;
    }
    const result = await executeReadOnlyQuery(connectionId, sql, [], {
      maxRows: maxRows ?? 1000,
      timeoutMs: timeout,
      signal: controller.signal,
    });
    if (res.writableEnded || controller.signal.aborted) return;
    const columnNames = result.columns.map(column => column.name);
    const flatRows = result.rows.map((row: any) => columnNames.map(column => row[column]));

    res.json({
      columns: columnNames,
      rows: flatRows,
      rowCount: result.rowCount,
      executionTime: result.executionTime,
      truncated: result.truncated,
    });
  } catch (error: any) {
    if (res.writableEnded || controller.signal.aborted) return;
    const status = errorStatus(error, 500);
    console.error('[database/query] Error:', error.message);
    res.status(status).json({
      columns: [],
      rows: [],
      rowCount: 0,
      executionTime: 0,
      error: sanitizeDatabaseError(error),
    });
  } finally {
    res.off('close', onClose);
  }
});

router.delete('/connections/:id/pool', async (req: Request, res: Response) => {
  try {
    closeConnectionPool(String(req.params.id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/connections/:id/ping', async (req: Request, res: Response) => {
  try {
    const pool = await getConnectionPool(String(req.params.id));
    if (!pool) {
      res.status(404).json({ error: 'Connection not found' });
      return;
    }
    const client = await pool.connect();
    client.release();
    res.json({ reachable: true });
  } catch (error: any) {
    res.json({ reachable: false, error: sanitizeDatabaseError(error) });
  }
});

export default router;
