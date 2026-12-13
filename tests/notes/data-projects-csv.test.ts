import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {
  coerceCsvValue,
  type CsvParseLimits,
  iterateCsvRecords,
  previewCsv,
  validateColumnMapping,
} from '../../server/services/dataProjects/csv.js';
import { columnsSchemaMatches } from '../../server/services/dataProjects/importService.js';
import { executeProjectQueryForNote } from '../../server/services/dataProjects/projectService.js';
import { encryptDatabasePassword } from '../../server/services/databaseConnectionService.js';
import { closeAnalyticsPools, closeProjectScopedPools, dataProjectsConfig } from '../../server/services/dataProjects/config.js';
import { storageConfig } from '../../server/services/storage/config.js';
import { pool } from '../../server/db/pg.js';

const DEFAULT_LIMITS: CsvParseLimits = {
  maxBytes: 1024 * 1024,
  maxRows: 1000,
  maxColumns: 100,
  maxFieldChars: 32_768,
  previewSampleRows: 100,
};

async function* csvChunks(input: string | Buffer, chunkSize = 1) {
  const bytes = typeof input === 'string' ? Buffer.from(input) : input;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    yield bytes.subarray(offset, offset + chunkSize);
  }
}

const csvRecords = (input: string | Buffer, limits = DEFAULT_LIMITS) =>
  Array.fromAsync(iterateCsvRecords(csvChunks(input), limits));

test('the upload limit defaults to 1 GiB for Storage and Data Project CSVs', (t) => {
  const names = ['STORAGE_MAX_UPLOAD_BYTES', 'DATA_PROJECTS_MAX_CSV_BYTES'];
  for (const name of names) {
    const previous = process.env[name];
    delete process.env[name];
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }

  const gibibyte = 1024 ** 3;
  assert.equal(storageConfig().maxUploadBytes, gibibyte);
  assert.equal(dataProjectsConfig().maxCsvBytes, gibibyte);
  process.env.DATA_PROJECTS_MAX_CSV_BYTES = String(gibibyte);
  assert.equal(dataProjectsConfig().maxCsvBytes, gibibyte);
});

test('streamed CSV accepts a split UTF-8 BOM and rejects invalid encodings and oversized files', async () => {
  const withBom = '\uFEFFa,b\n1,café\n';
  assert.deepEqual((await csvRecords(withBom)).map(record => record.fields), [['a', 'b'], ['1', 'café']]);

  const utf16 = Buffer.from([0xff, 0xfe, 0x61, 0x00]);
  await assert.rejects(csvRecords(utf16), /UTF-16 BOM/);

  const withNul = Buffer.from('a,b\n1\x002,3\n', 'utf8');
  await assert.rejects(csvRecords(withNul), /NUL/);
  await assert.rejects(csvRecords(Buffer.from([0x61, 0x0a, 0xc3])), /UTF-8/);
  await assert.rejects(csvRecords('a,b\n1,2\n', { ...DEFAULT_LIMITS, maxBytes: 4 }), /limit/);
});

test('iterateCsvRecords parses RFC 4180 CRLF, quoted commas, doubled quotes, and multiline fields', async () => {
  const csv = [
    '"id","title","notes"',
    '1,"Loft, SoHo","Line one\r\nLine ""two"""',
    '2,"Quiet Studio","Plain"',
  ].join('\r\n');

  const rows = await csvRecords(csv);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0].fields, ['id', 'title', 'notes']);
  assert.deepEqual(rows[1].fields, ['1', 'Loft, SoHo', 'Line one\r\nLine "two"']);
  assert.deepEqual(rows[2].fields, ['2', 'Quiet Studio', 'Plain']);
});

test('iterateCsvRecords rejects unclosed quotes, mid-field quotes, and column count mismatch with row number', async () => {
  await assert.rejects(csvRecords('a,b\n1,"unclosed'), /Unclosed quote/i);
  await assert.rejects(csvRecords('a,b\n1,bad"quote\n'), /row 2/i);
  await assert.rejects(csvRecords('a,b\n1,2,3\n'), /row 2.*expected 2/i);
});

test('previewCsv proposes types, handles empties/nullable, and flags leading-zero codes and non-ISO dates', async () => {
  const csv = [
    'zip_code,price,is_superhost,listed_at,empty_col,ambiguous_date',
    '02138,145.50,true,2026-01-15,,01/02/2026',
    '10001,200,false,2026-02-20,,03/04/2026',
    '07030,,true,2026-03-01,,12/05/2026',
  ].join('\n');

  const preview = await previewCsv(csvChunks(csv, 11), DEFAULT_LIMITS);
  assert.equal(preview.totalDataRows, 3);
  assert.equal(preview.columns.length, 6);

  const [zip, price, host, listed, emptyCol, ambig] = preview.columns;
  assert.equal(zip.columnName, 'zip_code');
  assert.equal(zip.type, 'text');
  assert.ok(zip.warnings.some(w => /leading zeros/i.test(w)));

  assert.equal(price.type, 'decimal');
  assert.equal(price.nullable, true);
  assert.equal(price.emptyCount, 1);

  assert.equal(host.type, 'boolean');
  assert.equal(listed.type, 'date');

  assert.equal(emptyCol.type, 'text');
  assert.equal(emptyCol.nullable, true);
  assert.ok(emptyCol.warnings.some(w => /empty/i.test(w)));

  assert.equal(ambig.type, 'text');
  assert.ok(ambig.warnings.some(w => /MM\/DD\/YYYY|Non-ISO/i.test(w)));
});

test('coerceCsvValue converts valid values and throws exact row/column errors on invalid values', () => {
  const countSpec = { sourceIndex: 0, sourceName: 'count', columnName: 'count', type: 'integer' as const, nullable: false };
  const nullableCount = { ...countSpec, nullable: true };
  assert.equal(coerceCsvValue(' 42 ', countSpec, 2), '42');
  assert.equal(coerceCsvValue('', nullableCount, 2), null);
  assert.throws(() => coerceCsvValue('', countSpec, 2), /Row 2, column "count".*empty/i);
  assert.throws(() => coerceCsvValue('12.5', countSpec, 3), /Row 3, column "count".*integer/i);

  const priceSpec = { sourceIndex: 1, sourceName: 'price', columnName: 'price', type: 'decimal' as const, nullable: false };
  assert.equal(coerceCsvValue('19.95', priceSpec, 4), '19.95');
  assert.throws(() => coerceCsvValue('NaN', priceSpec, 4), /decimal/);

  const flagSpec = { sourceIndex: 2, sourceName: 'flag', columnName: 'flag', type: 'boolean' as const, nullable: false };
  assert.equal(coerceCsvValue('YES', flagSpec, 5), true);
  assert.equal(coerceCsvValue('0', flagSpec, 5), false);
  assert.throws(() => coerceCsvValue('maybe', flagSpec, 5), /boolean/);

  const daySpec = { sourceIndex: 3, sourceName: 'day', columnName: 'day', type: 'date' as const, nullable: false };
  assert.equal(coerceCsvValue('2026-02-28', daySpec, 6), '2026-02-28');
  assert.throws(() => coerceCsvValue('2026-02-30', daySpec, 6), /ISO YYYY-MM-DD date/);
});

test('validateColumnMapping deduplicates/validates SQL column identifiers and enforces uniqueness', () => {
  const validated = validateColumnMapping(
    [
      { sourceIndex: 0, sourceName: 'Neighborhood Name', columnName: 'neighborhood', type: 'text', nullable: false },
      { sourceIndex: 1, sourceName: 'price ($)', columnName: 'price_usd', type: 'decimal', nullable: false },
      { sourceIndex: 2, sourceName: 'Neighborhood Name', columnName: 'neighborhood_2', type: 'text', nullable: true },
    ],
    3,
    DEFAULT_LIMITS.maxColumns
  );
  assert.equal(validated.length, 3);

  assert.throws(
    () =>
      validateColumnMapping(
        [
          { sourceIndex: 0, sourceName: 'a', columnName: 'dup', type: 'text', nullable: true },
          { sourceIndex: 1, sourceName: 'b', columnName: 'dup', type: 'text', nullable: true },
        ],
        2,
        DEFAULT_LIMITS.maxColumns
      ),
    /Duplicate target column/i
  );
});

test('columnsSchemaMatches compares column name, PostgreSQL type, and nullability for CSV replace mode', () => {
  const existingCols = [
    { name: 'month', type: 'date', pgType: 'DATE', nullable: false },
    { name: 'revenue', type: 'decimal', pgType: 'NUMERIC', nullable: true },
  ];
  const sameMapping = [
    { sourceIndex: 0, sourceName: 'month', columnName: 'month', type: 'date' as const, nullable: false },
    { sourceIndex: 1, sourceName: 'revenue', columnName: 'revenue', type: 'decimal' as const, nullable: true },
  ];
  assert.equal(columnsSchemaMatches(existingCols, sameMapping), true);

  // Changed pgType
  assert.equal(
    columnsSchemaMatches(existingCols, [
      sameMapping[0],
      { ...sameMapping[1], type: 'text' },
    ]),
    false,
  );
  // Changed nullable
  assert.equal(
    columnsSchemaMatches(existingCols, [
      sameMapping[0],
      { ...sameMapping[1], nullable: false },
    ]),
    false,
  );
  // Extra column
  assert.equal(
    columnsSchemaMatches(existingCols, [
      ...sameMapping,
      { sourceIndex: 2, sourceName: 'region', columnName: 'region', type: 'text', nullable: true },
    ]),
    false,
  );
});

test('executeProjectQueryForNote validates SELECT SQL, runs as reader role, retries 42501 after grant backfill, and bounds payload size', async (t) => {
  const origQuery = pg.Pool.prototype.query;
  const origConnect = pg.Pool.prototype.connect;
  const savedEnv = {
    DATA_PROJECTS_ENABLED: process.env.DATA_PROJECTS_ENABLED,
    ANALYTICS_PG_HOST: process.env.ANALYTICS_PG_HOST,
    ANALYTICS_PG_DATABASE: process.env.ANALYTICS_PG_DATABASE,
    ANALYTICS_PG_USER: process.env.ANALYTICS_PG_USER,
    ANALYTICS_PG_PASSWORD: process.env.ANALYTICS_PG_PASSWORD,
    DATABASE_ENCRYPTION_KEY: process.env.DATABASE_ENCRYPTION_KEY,
  };

  process.env.DATA_PROJECTS_ENABLED = 'true';
  process.env.ANALYTICS_PG_HOST = '127.0.0.1';
  process.env.ANALYTICS_PG_DATABASE = 'dp_query_note_unit_test';
  process.env.ANALYTICS_PG_USER = 'postgres';
  process.env.ANALYTICS_PG_PASSWORD = 'secret';
  process.env.DATABASE_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const projectId = 'dp_0123456789abcdef';
  const encryptedPass = encryptDatabasePassword('Abcd1234Abcd1234Abcd1234');
  let queryCalls = 0;
  let grantedBackfill = false;
  let oversizedMode = false;
  const connectedUsers: string[] = [];

  const mockPoolQuery = async function (sqlText: unknown) {
    const sqlStr = typeof sqlText === 'string' ? sqlText : String((sqlText as any)?.text || '');
    if (/dp_catalog\.migrations/i.test(sqlStr)) return { rows: [{ version: 1 }] };
    if (/FROM notes WHERE id =/i.test(sqlStr)) return { rows: [{ id: 'note_1' }] };
    if (/FROM dp_catalog\.projects WHERE id =/i.test(sqlStr)) {
      return {
        rows: [
          {
            id: projectId,
            display_name: 'Sales CSV',
            description: '',
            schema_name: 'dp_proj_test',
            author_role: 'dp_author_test',
            author_password_encrypted: encryptedPass,
            reader_role: 'dp_reader_test',
            reader_password_encrypted: encryptedPass,
            provisioning_state: 'ready',
            provisioning_error: null,
            idempotency_key: null,
            created_at: '2026-11-24T00:00:00Z',
            updated_at: '2026-11-24T00:00:00Z',
          },
        ],
      };
    }
    return { rows: [] };
  };
  (pg.Pool.prototype as any).query = mockPoolQuery;
  t.mock.method(pool, 'query', mockPoolQuery as typeof pool.query);

  (pg.Pool.prototype as any).connect = async function () {
    const user = String((this as any).options?.user || 'postgres');
    connectedUsers.push(user);
    return {
      query: async (sqlText: string) => {
        if (/FROM pg_roles/i.test(sqlText)) {
          return { rows: [{ rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false, rolreplication: false }] };
        }
        if (/information_schema\.tables/i.test(sqlText)) {
          return { rows: [{ table_name: 'sales_csv' }] };
        }
        if (/GRANT SELECT ON/i.test(sqlText)) {
          grantedBackfill = true;
          return { rows: [] };
        }
        if (/FROM \(SELECT/i.test(sqlText) || /__dp_note_query/i.test(sqlText)) {
          queryCalls += 1;
          if (queryCalls === 1) {
            const err: any = new Error('permission denied for table sales_csv');
            err.code = '42501';
            throw err;
          }
          if (oversizedMode) {
            const bigText = 'x'.repeat(220 * 1024);
            return {
              fields: [{ name: 'payload' }],
              rows: [{ payload: bigText }],
            };
          }
          return {
            fields: [{ name: 'month' }, { name: 'revenue' }],
            rows: [{ month: '2026-01-01', revenue: 420 }],
          };
        }
        return { rows: [] };
      },
      release: () => {},
    };
  };

  try {
    // Rejects non-SELECT query
    await assert.rejects(
      () => executeProjectQueryForNote('note_1', projectId, 'DELETE FROM sales_csv'),
      (err: any) => err?.status === 400 && /SELECT/i.test(err.message),
    );

    // Executes SELECT as reader_role and retries cleanly on 42501 after backfilling SELECT grant
    const res = await executeProjectQueryForNote('note_1', projectId, 'SELECT month, revenue FROM sales_csv', { maxRows: 100 });
    assert.equal(grantedBackfill, true);
    assert.deepEqual(connectedUsers, ['dp_reader_test', 'postgres', 'dp_reader_test']);
    assert.deepEqual(res.columns, ['month', 'revenue']);
    assert.deepEqual(res.rows, [['2026-01-01', 420]]);
    assert.equal(res.projectName, 'Sales CSV');

    // Enforces 192 KiB note snapshot payload limit
    oversizedMode = true;
    await assert.rejects(
      () => executeProjectQueryForNote('note_1', projectId, 'SELECT payload FROM huge_tbl', { maxRows: 100 }),
      (err: any) => err?.status === 413 && /snapshot limit/i.test(err.message),
    );
  } finally {
    pg.Pool.prototype.query = origQuery;
    pg.Pool.prototype.connect = origConnect;
    closeProjectScopedPools(projectId);
    closeAnalyticsPools();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
