import { pool } from './pg';
import { SCHEMA_SQL } from './schema';
import { bootstrapAdminUserFromEnv } from './users';

function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingle = false;
  let inLineComment = false;
  let dollarTag: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (inLineComment) {
      current += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (dollarTag) {
      if (sql.startsWith(dollarTag, i)) {
        current += dollarTag;
        i += dollarTag.length - 1;
        dollarTag = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (inSingle) {
      current += ch;
      if (ch === "'") {
        if (sql[i + 1] === "'") current += sql[++i];
        else inSingle = false;
      }
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      inLineComment = true;
      current += '--';
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      current += ch;
      continue;
    }
    if (ch === '$') {
      const match = sql.slice(i).match(/^\$[A-Za-z_0-9]*\$/);
      if (match) {
        dollarTag = match[0];
        current += dollarTag;
        i += dollarTag.length - 1;
        continue;
      }
    }
    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed.replace(/--[^\n]*/g, '').trim().length > 0) statements.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail.replace(/--[^\n]*/g, '').trim().length > 0) statements.push(tail);
  return statements;
}

async function runSqlScript(client: { query: (text: string) => Promise<unknown> }, sql: string): Promise<void> {
  try {
    await client.query(sql);
  } catch (batchErr: any) {
    for (const statement of splitSqlStatements(sql)) {
      try {
        await client.query(statement);
      } catch (err: any) {
        const preview = statement.replace(/\s+/g, ' ').slice(0, 120);
        throw new Error(`${err.message} — while running: ${preview}`);
      }
    }
    throw batchErr;
  }
}

export async function runAllMigrations(): Promise<void> {
  const client = await pool.connect();
  try {
    console.log('[db] PostgreSQL connection established');
    await runSqlScript(client, SCHEMA_SQL);
  } finally {
    client.release();
  }

  await bootstrapAdminUserFromEnv();

  if (process.env.STORAGE_ENABLED !== 'false') {
    const { migrateStorage } = await import('./storage');
    await migrateStorage();
    console.log('[db] Storage and note artifact schemas ensured');
  }

  if (process.env.DATA_PROJECTS_ENABLED === 'true') {
    const { migrateDataProjects } = await import('./dataProjects');
    const result = await migrateDataProjects();
    console.log(`[db] Data projects schema v${result.version} ensured on ${result.database}`);
  }
}

export async function initializeDatabase(): Promise<boolean> {
  try {
    if (process.env.AUTO_MIGRATE !== 'false') {
      await runAllMigrations();
    } else {
      await pool.query('SELECT 1');
      await bootstrapAdminUserFromEnv();
    }
    const { backfillNotePublications } = await import('../services/notePublications');
    await backfillNotePublications();
    return true;
  } catch (err: any) {
    console.error('[db] Failed to initialize database:', err.message);
    return false;
  }
}

export async function initializeDatabaseWithRetry(maxRetries = 10, delayMs = 3000): Promise<void> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const ok = await initializeDatabase();
    if (ok) return;
    if (attempt < maxRetries) {
      console.log(`[db] Retrying in ${delayMs / 1000}s... (attempt ${attempt}/${maxRetries})`);
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  throw new Error(`All ${maxRetries} database initialization attempts failed`);
}

export { pool };
