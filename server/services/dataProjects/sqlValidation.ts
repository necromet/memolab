import { parse } from 'pgsql-ast-parser';
import { DataProjectError } from './config';

const ALLOWED_ROOT_TYPES = new Set([
  'select',
  'with',
  'with recursive',
  'union',
  'union all',
  'intersect',
  'except',
]);

const UNSAFE_AST_TYPES = new Set([
  'insert',
  'update',
  'delete',
  'truncate',
  'create table',
  'create index',
  'create sequence',
  'create extension',
  'create view',
  'create materialized view',
  'create schema',
  'create role',
  'create function',
  'alter table',
  'alter view',
  'alter index',
  'alter sequence',
  'alter schema',
  'alter role',
  'drop table',
  'drop view',
  'drop materialized view',
  'drop index',
  'drop sequence',
  'drop schema',
  'drop role',
  'set',
  'commit',
  'rollback',
  'start transaction',
  'prepare',
  'deallocate',
  'copy',
  'grant',
  'revoke',
  'refresh materialized view',
  'do',
  'values',
]);

const DISALLOWED_FUNCTIONS = new Set([
  'pg_sleep',
  'pg_sleep_for',
  'pg_sleep_until',
  'pg_read_file',
  'pg_read_binary_file',
  'pg_stat_file',
  'pg_ls_dir',
  'pg_ls_logdir',
  'pg_ls_waldir',
  'pg_ls_tmpdir',
  'lo_import',
  'lo_export',
  'lo_get',
  'lo_put',
  'lo_create',
  'lo_unlink',
  'set_config',
  'pg_terminate_backend',
  'pg_cancel_backend',
  'pg_reload_conf',
  'pg_rotate_logfile',
  'query_to_xml',
  'query_to_json',
  'dblink',
  'dblink_exec',
  'dblink_connect',
  'dblink_send_query',
]);

function inspectAstNode(value: unknown, insideCteOrUnion = false): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) inspectAstNode(item, insideCteOrUnion);
    return;
  }
  const node = value as Record<string, any>;
  if (typeof node.type === 'string') {
    const typeLower = node.type.toLowerCase();
    // VALUES is valid inside a WITH CTE or UNION branch, just not as an arbitrary statement without SELECT.
    if (UNSAFE_AST_TYPES.has(typeLower) && !(insideCteOrUnion && typeLower === 'values')) {
      throw new DataProjectError(
        'unsafe_sql',
        `Only read-only SELECT queries are allowed. ${node.type.toUpperCase()} is not permitted.`,
        400,
      );
    }
    if (typeLower === 'call' && !node.function) {
      throw new DataProjectError('unsafe_sql', 'Only read-only SELECT queries are allowed. CALL is not permitted.', 400);
    }
    if (typeLower === 'call' && node.function?.name) {
      const fnName = String(node.function.name).toLowerCase();
      if (DISALLOWED_FUNCTIONS.has(fnName) || fnName.startsWith('dblink')) {
        throw new DataProjectError(
          'unsafe_sql',
          `Function ${fnName}() is not permitted in Data project queries.`,
          400,
        );
      }
    }
  }
  if (node.for) {
    throw new DataProjectError(
      'unsafe_sql',
      'Row-locking clauses (FOR UPDATE / FOR SHARE) are not permitted.',
      400,
    );
  }
  const nextInsideCteOrUnion =
    insideCteOrUnion ||
    (typeof node.type === 'string' && ['with', 'with recursive', 'union', 'union all', 'intersect', 'except'].includes(node.type.toLowerCase()));
  for (const [key, child] of Object.entries(node)) {
    if (key === 'type') continue;
    if (child && typeof child === 'object') {
      inspectAstNode(child, nextInsideCteOrUnion);
    }
  }
}

/**
 * Strip trailing semicolons and trailing comments outside quotes so the
 * validated SELECT body can be wrapped cleanly in SELECT * FROM (...) or CREATE VIEW ... AS ...
 */
export function stripTrailingSemicolons(sql: string): string {
  const input = sql.trim();
  const semicolonOffsets: number[] = [];
  let index = 0;
  let mode: 'normal' | 'single' | 'double' | 'line' | 'block' | 'dollar' = 'normal';
  let dollarTag = '';

  while (index < input.length) {
    const pair = input.slice(index, index + 2);
    if (mode === 'line') {
      if (input[index++] === '\n') mode = 'normal';
      continue;
    }
    if (mode === 'block') {
      index++;
      if (pair === '*/') {
        index++;
        mode = 'normal';
      }
      continue;
    }
    if (mode === 'single' || mode === 'double') {
      const quote = mode === 'single' ? "'" : '"';
      index++;
      if (input[index - 1] === quote) {
        if (input[index] === quote) index++;
        else mode = 'normal';
      }
      continue;
    }
    if (mode === 'dollar') {
      if (input.startsWith(dollarTag, index)) {
        index += dollarTag.length;
        mode = 'normal';
      } else {
        index++;
      }
      continue;
    }
    if (pair === '--') {
      index += 2;
      mode = 'line';
      continue;
    }
    if (pair === '/*') {
      index += 2;
      mode = 'block';
      continue;
    }
    if (input[index] === "'") {
      index++;
      mode = 'single';
      continue;
    }
    if (input[index] === '"') {
      index++;
      mode = 'double';
      continue;
    }
    const dollar = input.slice(index).match(/^\$[A-Za-z_0-9]*\$/)?.[0];
    if (dollar) {
      index += dollar.length;
      dollarTag = dollar;
      mode = 'dollar';
      continue;
    }
    if (input[index] === ';') {
      semicolonOffsets.push(index);
    }
    index++;
  }

  if (semicolonOffsets.length === 0) return input;
  // Remove only trailing semicolons while keeping comments before them intact.
  let end = input.length;
  for (let i = semicolonOffsets.length - 1; i >= 0; i--) {
    const semiPos = semicolonOffsets[i];
    const between = input.slice(semiPos + 1, end);
    const withoutComments = between.replace(/--[^\n]*(?:\n|$)/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (withoutComments.length === 0) {
      end = semiPos;
    } else {
      break;
    }
  }
  return input.slice(0, end).trim();
}

export function validateProjectSelectSql(rawSql: string): { statementType: string; cleanedSql: string } {
  if (typeof rawSql !== 'string' || !rawSql.trim()) {
    throw new DataProjectError('empty_sql', 'SQL query cannot be empty.', 400);
  }
  if (rawSql.length > 100_000) {
    throw new DataProjectError('sql_too_large', 'SQL query exceeds the 100 KB limit.', 400);
  }
  let statements: any[];
  try {
    statements = parse(rawSql);
  } catch (error: any) {
    throw new DataProjectError(
      'invalid_sql',
      `SQL must be one valid PostgreSQL SELECT statement: ${String(error?.message || 'syntax error').split('\n')[0]}`,
      400,
    );
  }
  if (statements.length !== 1) {
    throw new DataProjectError('multiple_statements', 'Only one SQL statement is allowed.', 400);
  }
  const root = statements[0];
  const rootType = String(root?.type || '').toLowerCase();
  if (!ALLOWED_ROOT_TYPES.has(rootType)) {
    throw new DataProjectError(
      'unsafe_sql',
      `Only read-only SELECT statements and CTEs are allowed. ${String(root?.type || 'statement').toUpperCase()} is not permitted.`,
      400,
    );
  }
  inspectAstNode(root, false);
  const cleanedSql = stripTrailingSemicolons(rawSql);
  if (!cleanedSql) {
    throw new DataProjectError('empty_sql', 'SQL query cannot be empty.', 400);
  }
  return { statementType: rootType, cleanedSql };
}
