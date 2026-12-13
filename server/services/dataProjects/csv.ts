export type CsvColumnType = 'text' | 'integer' | 'decimal' | 'boolean' | 'date';

export const CSV_COLUMN_TYPES: readonly CsvColumnType[] = ['text', 'integer', 'decimal', 'boolean', 'date'];

export const PG_TYPE_BY_CSV_TYPE: Record<CsvColumnType, string> = {
  text: 'TEXT',
  integer: 'BIGINT',
  decimal: 'NUMERIC',
  boolean: 'BOOLEAN',
  date: 'DATE',
};

const RESERVED_SYSTEM_COLUMNS = new Set([
  'ctid',
  'xmin',
  'xmax',
  'cmin',
  'cmax',
  'tableoid',
  'oid',
]);

export interface CsvParseLimits {
  maxBytes: number;
  maxRows: number;
  maxColumns: number;
  maxFieldChars: number;
  previewSampleRows: number;
}

export interface CsvColumnProposal {
  sourceIndex: number;
  sourceName: string;
  columnName: string;
  type: CsvColumnType;
  nullable: boolean;
  emptyCount: number;
  warnings: string[];
}

export interface CsvColumnMapping {
  sourceIndex: number;
  sourceName: string;
  columnName: string;
  type: CsvColumnType;
  nullable: boolean;
}

export interface CsvPreviewResult {
  headers: string[];
  columns: CsvColumnProposal[];
  sampleRows: string[][];
  totalDataRows: number;
  truncatedSample: boolean;
  warnings: string[];
  emptyHandlingSummary: string;
}

export class CsvValidationError extends Error {
  constructor(
    public code: string,
    message: string,
    public row?: number,
    public column?: number,
    public columnName?: string,
  ) {
    super(message);
    this.name = 'CsvValidationError';
  }
}

async function* decodeUtf8Csv(source: AsyncIterable<Buffer>, maxBytes: number) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let received = 0;
  let pendingByte: Buffer | undefined;
  let atStart = true;
  let hasContent = false;

  const decode = (bytes?: Buffer) => {
    let text: string;
    try {
      text = decoder.decode(bytes, { stream: bytes !== undefined });
    } catch {
      throw new CsvValidationError('invalid_encoding', 'CSV must be valid UTF-8 text.');
    }
    if (atStart && text) {
      atStart = false;
      if (text.startsWith('\uFEFF')) text = text.slice(1);
    }
    if (!hasContent && text.trim()) hasContent = true;
    return text;
  };

  for await (const chunk of source) {
    if (!chunk.length) continue;
    received += chunk.length;
    if (received > maxBytes) {
      throw new CsvValidationError('csv_too_large', `CSV exceeds the ${Math.round(maxBytes / (1024 * 1024))} MiB size limit.`);
    }
    if (pendingByte || received === chunk.length) {
      const first = pendingByte ? pendingByte[0] : chunk[0];
      const second = pendingByte ? chunk[0] : chunk[1];
      if ((first === 0xff && second === 0xfe) || (first === 0xfe && second === 0xff)) {
        throw new CsvValidationError('invalid_encoding', 'CSV must be UTF-8 encoded (UTF-16 BOM detected).');
      }
    }
    if (chunk.includes(0)) {
      throw new CsvValidationError('invalid_encoding', 'CSV contains NUL bytes and cannot be parsed as UTF-8 text.');
    }
    // Keep the first byte pending until the BOM can be checked across chunks.
    if (received === 1) {
      pendingByte = chunk;
      continue;
    }
    const text = decode(pendingByte ? Buffer.concat([pendingByte, chunk]) : chunk);
    pendingByte = undefined;
    if (text) yield text;
  }

  if (received === 0) {
    throw new CsvValidationError('empty_csv', 'The CSV file is empty.');
  }
  if (pendingByte) {
    const text = decode(pendingByte);
    if (text) yield text;
  }
  const tail = decode();
  if (!hasContent) {
    throw new CsvValidationError('empty_csv', 'The CSV file contains no header or data rows.');
  }
  if (tail) yield tail;
}

export function normalizeSqlIdentifier(raw: string, fallbackPrefix = 'col'): string {
  let slug = raw
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!slug || /^\d/.test(slug)) {
    slug = `${fallbackPrefix}_${slug}`.replace(/_+$/, '');
  }
  if (RESERVED_SYSTEM_COLUMNS.has(slug)) {
    slug = `${fallbackPrefix}_${slug}`;
  }
  if (!slug) slug = fallbackPrefix;
  return slug.slice(0, 63);
}

export function validateSqlIdentifier(name: string, kind: 'column' | 'table'): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(trimmed)) {
    throw new CsvValidationError(
      'invalid_identifier',
      `Invalid ${kind} name "${name}". Use lowercase letters, digits, and underscores starting with a letter or underscore (max 63 characters).`,
      undefined,
      undefined,
      kind === 'column' ? trimmed : undefined,
    );
  }
  if (kind === 'column' && RESERVED_SYSTEM_COLUMNS.has(trimmed)) {
    throw new CsvValidationError(
      'reserved_identifier',
      `Column name "${trimmed}" is reserved by PostgreSQL.`,
      undefined,
      undefined,
      trimmed,
    );
  }
  return trimmed;
}

export async function* iterateCsvRecords(
  bytes: AsyncIterable<Buffer>,
  limits: Pick<CsvParseLimits, 'maxBytes' | 'maxRows' | 'maxColumns' | 'maxFieldChars'>,
): AsyncGenerator<{ rowNumber: number; fields: string[] }> {
  let rowNumber = 1;
  let fields: string[] = [];
  let value = '';
  let inQuotes = false;
  let atFieldStart = true;
  let justClosedQuote = false;
  let quoteOpenedRow = 1;
  let quoteOpenedCol = 1;
  let expectedColumns: number | null = null;
  let dataRows = 0;

  const append = (text: string) => {
    if (value.length + text.length > limits.maxFieldChars) {
      throw new CsvValidationError(
        'field_too_large',
        `Row ${rowNumber}, column ${fields.length + 1} exceeds the ${limits.maxFieldChars.toLocaleString()} character limit.`,
        rowNumber,
        fields.length + 1,
      );
    }
    value += text;
  };

  const pushField = () => {
    fields.push(value);
    if (fields.length > limits.maxColumns) {
      throw new CsvValidationError(
        'too_many_columns',
        `Row ${rowNumber} exceeds the ${limits.maxColumns} column limit.`,
        rowNumber,
        fields.length,
      );
    }
    value = '';
    atFieldStart = true;
    justClosedQuote = false;
  };

  const emitRecord = () => {
    pushField();
    if (rowNumber === 1) {
      if (fields.length === 0 || (fields.length === 1 && fields[0].trim() === '')) {
        throw new CsvValidationError('missing_header', 'CSV header row is empty.', 1, 1);
      }
      expectedColumns = fields.length;
    } else {
      dataRows++;
      if (dataRows > limits.maxRows) {
        throw new CsvValidationError(
          'too_many_rows',
          `CSV exceeds the ${limits.maxRows.toLocaleString()} row limit.`,
          rowNumber,
        );
      }
      if (expectedColumns !== null && fields.length !== expectedColumns) {
        throw new CsvValidationError(
          'malformed_row',
          `Row ${rowNumber} has ${fields.length} column${fields.length === 1 ? '' : 's'}, expected ${expectedColumns}.`,
          rowNumber,
          fields.length,
        );
      }
    }
    const emitted = { rowNumber, fields };
    fields = [];
    rowNumber++;
    return emitted;
  };

  const quotedText = /[^"]+/y;
  const unquotedText = /[^",\r\n]+/y;
  let skipLineFeed = false;

  for await (const source of decodeUtf8Csv(bytes, limits.maxBytes)) {
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (skipLineFeed) {
        skipLineFeed = false;
        if (ch === '\n') continue;
      }
      if (inQuotes) {
        if (ch === '"') {
          inQuotes = false;
          justClosedQuote = true;
        } else {
          quotedText.lastIndex = i;
          append(quotedText.exec(source)![0]);
          i = quotedText.lastIndex - 1;
        }
      } else if (ch === ',') {
        pushField();
      } else if (ch === '\r' || ch === '\n') {
        skipLineFeed = ch === '\r';
        yield emitRecord();
      } else if (ch === '"' && (atFieldStart || justClosedQuote)) {
        if (justClosedQuote) {
          append('"');
        } else {
          quoteOpenedRow = rowNumber;
          quoteOpenedCol = fields.length + 1;
        }
        inQuotes = true;
        atFieldStart = false;
        justClosedQuote = false;
      } else if (justClosedQuote || ch === '"') {
        const reason = justClosedQuote ? `unexpected character "${ch}" after closing quote` : 'unescaped quote inside an unquoted field';
        throw new CsvValidationError('malformed_quote', `Row ${rowNumber}, column ${fields.length + 1}: ${reason}.`, rowNumber, fields.length + 1);
      } else {
        unquotedText.lastIndex = i;
        append(unquotedText.exec(source)![0]);
        i = unquotedText.lastIndex - 1;
        atFieldStart = false;
      }
    }
  }

  if (inQuotes) {
    throw new CsvValidationError(
      'unclosed_quote',
      `Row ${quoteOpenedRow}, column ${quoteOpenedCol}: unclosed quoted field at end of file.`,
      quoteOpenedRow,
      quoteOpenedCol,
    );
  }

  if (!atFieldStart || fields.length > 0 || justClosedQuote) {
    yield emitRecord();
  }
}

const INT_RE = /^[+-]?\d+$/;
const LEADING_ZERO_INT_RE = /^[+-]?0\d+$/;
const DECIMAL_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLASH_DATE_RE = /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/;
const STRICT_BOOL_LITERALS = new Set(['true', 'false']);
const ACCEPTED_BOOL_TRUE = new Set(['true', 't', 'yes', 'y', '1']);
const ACCEPTED_BOOL_FALSE = new Set(['false', 'f', 'no', 'n', '0']);
const PG_BIGINT_MIN = -9223372036854775808n;
const PG_BIGINT_MAX = 9223372036854775807n;

export function isValidIsoDate(raw: string): boolean {
  const match = ISO_DATE_RE.exec(raw);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

export function isCsvCellEmpty(raw: string, type: CsvColumnType): boolean {
  return type === 'text' ? raw === '' : raw.trim() === '';
}

export function coerceCsvValue(
  raw: string,
  spec: Pick<CsvColumnMapping, 'columnName' | 'type' | 'nullable' | 'sourceIndex'>,
  sourceRowNumber: number,
): string | boolean | null {
  const colPos = spec.sourceIndex + 1;
  if (isCsvCellEmpty(raw, spec.type)) {
    if (!spec.nullable) {
      throw new CsvValidationError(
        'empty_value_not_allowed',
        `Row ${sourceRowNumber}, column "${spec.columnName}": empty value is not allowed (column requires non-null values).`,
        sourceRowNumber,
        colPos,
        spec.columnName,
      );
    }
    return null;
  }

  if (spec.type === 'text') {
    return raw;
  }

  const trimmed = raw.trim();

  if (spec.type === 'integer') {
    if (!INT_RE.test(trimmed)) {
      throw new CsvValidationError(
        'type_conversion_failed',
        `Row ${sourceRowNumber}, column "${spec.columnName}": "${trimmed.slice(0, 40)}" is not a valid integer.`,
        sourceRowNumber,
        colPos,
        spec.columnName,
      );
    }
    try {
      const parsed = BigInt(trimmed);
      if (parsed < PG_BIGINT_MIN || parsed > PG_BIGINT_MAX) {
        throw new Error('overflow');
      }
      return parsed.toString();
    } catch {
      throw new CsvValidationError(
        'type_conversion_failed',
        `Row ${sourceRowNumber}, column "${spec.columnName}": "${trimmed.slice(0, 40)}" is outside 64-bit integer range.`,
        sourceRowNumber,
        colPos,
        spec.columnName,
      );
    }
  }

  if (spec.type === 'decimal') {
    if (!DECIMAL_RE.test(trimmed)) {
      throw new CsvValidationError(
        'type_conversion_failed',
        `Row ${sourceRowNumber}, column "${spec.columnName}": "${trimmed.slice(0, 40)}" is not a valid decimal number.`,
        sourceRowNumber,
        colPos,
        spec.columnName,
      );
    }
    return trimmed;
  }

  if (spec.type === 'boolean') {
    const lower = trimmed.toLowerCase();
    if (ACCEPTED_BOOL_TRUE.has(lower)) return true;
    if (ACCEPTED_BOOL_FALSE.has(lower)) return false;
    throw new CsvValidationError(
      'type_conversion_failed',
      `Row ${sourceRowNumber}, column "${spec.columnName}": "${trimmed.slice(0, 40)}" is not a valid boolean (use true/false, yes/no, or 1/0).`,
      sourceRowNumber,
      colPos,
      spec.columnName,
    );
  }

  if (spec.type === 'date') {
    if (!isValidIsoDate(trimmed)) {
      throw new CsvValidationError(
        'type_conversion_failed',
        `Row ${sourceRowNumber}, column "${spec.columnName}": "${trimmed.slice(0, 40)}" is not a valid ISO YYYY-MM-DD date.`,
        sourceRowNumber,
        colPos,
        spec.columnName,
      );
    }
    return trimmed;
  }

  throw new CsvValidationError('invalid_column_type', `Unsupported column type: ${spec.type}`);
}

function proposeColumnType(values: string[]): { type: CsvColumnType; emptyCount: number; warnings: string[] } {
  let emptyCount = 0;
  const nonEmpty: string[] = [];
  for (const raw of values) {
    if (raw.trim() === '') {
      emptyCount++;
    } else {
      nonEmpty.push(raw.trim());
    }
  }
  const warnings: string[] = [];
  if (nonEmpty.length === 0) {
    warnings.push('All sampled rows are empty; defaulted to text.');
    return { type: 'text', emptyCount, warnings };
  }

  const allIsoDate = nonEmpty.every((v) => isValidIsoDate(v));
  if (allIsoDate) {
    return { type: 'date', emptyCount, warnings };
  }

  const allStrictBool = nonEmpty.every((v) => STRICT_BOOL_LITERALS.has(v.toLowerCase()));
  if (allStrictBool) {
    return { type: 'boolean', emptyCount, warnings };
  }

  const allZeroOrOne = nonEmpty.every((v) => v === '0' || v === '1');
  if (allZeroOrOne) {
    warnings.push('Sample contains only 0 and 1; inferred integer (switch to boolean if it represents flags).');
    return { type: 'integer', emptyCount, warnings };
  }

  const allInt = nonEmpty.every((v) => INT_RE.test(v));
  if (allInt) {
    const hasLeadingZero = nonEmpty.some((v) => LEADING_ZERO_INT_RE.test(v));
    if (hasLeadingZero) {
      warnings.push('Leading zeros detected; defaulted to text to preserve codes/IDs (choose integer if numeric).');
      return { type: 'text', emptyCount, warnings };
    }
    const allInBigIntRange = nonEmpty.every((v) => {
      try {
        const b = BigInt(v);
        return b >= PG_BIGINT_MIN && b <= PG_BIGINT_MAX;
      } catch {
        return false;
      }
    });
    if (allInBigIntRange) {
      return { type: 'integer', emptyCount, warnings };
    }
    warnings.push('Integer values exceed 64-bit range; defaulted to decimal.');
    return { type: 'decimal', emptyCount, warnings };
  }

  const allDecimal = nonEmpty.every((v) => DECIMAL_RE.test(v));
  if (allDecimal) {
    return { type: 'decimal', emptyCount, warnings };
  }

  if (nonEmpty.some((v) => SLASH_DATE_RE.test(v))) {
    warnings.push('Non-ISO date strings (such as MM/DD/YYYY) detected; kept as text because date columns require YYYY-MM-DD.');
  } else {
    const numericCount = nonEmpty.filter((v) => DECIMAL_RE.test(v)).length;
    if (numericCount > 0 && numericCount < nonEmpty.length) {
      warnings.push('Mixed numeric and non-numeric values in sample; defaulted to text.');
    }
  }

  return { type: 'text', emptyCount, warnings };
}

export async function previewCsv(
  bytes: AsyncIterable<Buffer>,
  limits: CsvParseLimits,
  candidateMapping?: CsvColumnMapping[],
): Promise<CsvPreviewResult> {
  let headers: string[] = [];
  const sampleRows: string[][] = [];
  let totalDataRows = 0;
  let sampleChars = 0;
  const maxSampleChars = 4 * 1024 ** 2;

  for await (const record of iterateCsvRecords(bytes, limits)) {
    if (record.rowNumber === 1) {
      headers = record.fields.map((h) => h.trim());
      if (headers.some((h) => !h)) {
        const emptyIdx = headers.findIndex((h) => !h);
        throw new CsvValidationError(
          'empty_header',
          `Header column ${emptyIdx + 1} is empty. Every CSV column must have a header name.`,
          1,
          emptyIdx + 1,
        );
      }
      continue;
    }
    totalDataRows++;
    if (totalDataRows <= limits.previewSampleRows && sampleChars <= maxSampleChars) {
      sampleChars += record.fields.reduce((sum, field) => sum + field.length, 0);
      if (sampleChars <= maxSampleChars) sampleRows.push(record.fields);
    }
  }

  if (totalDataRows === 0) {
    throw new CsvValidationError('no_data_rows', 'CSV contains headers but zero data rows.');
  }

  const usedNames = new Set<string>();
  const columns: CsvColumnProposal[] = headers.map((sourceName, index) => {
    const base = normalizeSqlIdentifier(sourceName, `col_${index + 1}`);
    let candidate = base;
    let suffix = 2;
    while (usedNames.has(candidate)) {
      const suffixStr = `_${suffix++}`;
      candidate = base.slice(0, 63 - suffixStr.length) + suffixStr;
    }
    usedNames.add(candidate);

    const sampleValues = sampleRows.map((row) => row[index] ?? '');
    const inferred = proposeColumnType(sampleValues);
    return {
      sourceIndex: index,
      sourceName,
      columnName: candidate,
      type: inferred.type,
      nullable: true,
      emptyCount: inferred.emptyCount,
      warnings: inferred.warnings,
    };
  });

  if (candidateMapping) {
    const validated = validateColumnMapping(candidateMapping, headers.length, limits.maxColumns);
    for (let rIdx = 0; rIdx < sampleRows.length; rIdx++) {
      const row = sampleRows[rIdx];
      for (const spec of validated) {
        coerceCsvValue(row[spec.sourceIndex] ?? '', spec, rIdx + 2);
      }
    }
  }

  const truncatedSample = totalDataRows > sampleRows.length;
  const warnings: string[] = [];
  if (truncatedSample) {
    warnings.push(
      `Showing the first ${sampleRows.length} of ${totalDataRows.toLocaleString()} rows. All ${totalDataRows.toLocaleString()} rows will be validated strictly during import.`,
    );
  }

  return {
    headers,
    columns,
    sampleRows,
    totalDataRows,
    truncatedSample,
    warnings,
    emptyHandlingSummary:
      'Empty cells are imported as SQL NULL when a column allows nulls (or rejected with row & column if NOT NULL is required).',
  };
}

export function validateColumnMapping(
  mapping: unknown,
  expectedHeaderCount: number,
  maxColumns: number,
): CsvColumnMapping[] {
  if (!Array.isArray(mapping) || mapping.length === 0) {
    throw new CsvValidationError('invalid_mapping', 'Provide column mappings for the CSV dataset.');
  }
  if (mapping.length !== expectedHeaderCount || mapping.length > maxColumns) {
    throw new CsvValidationError(
      'invalid_mapping',
      `Column mapping count (${mapping.length}) does not match CSV header count (${expectedHeaderCount}).`,
    );
  }

  const seenIndices = new Set<number>();
  const seenNames = new Set<string>();
  const validated: CsvColumnMapping[] = [];

  for (const item of mapping) {
    if (!item || typeof item !== 'object') {
      throw new CsvValidationError('invalid_mapping', 'Each column mapping entry must be an object.');
    }
    const raw = item as Record<string, unknown>;
    const sourceIndex = Number(raw.sourceIndex);
    if (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex >= expectedHeaderCount || seenIndices.has(sourceIndex)) {
      throw new CsvValidationError('invalid_mapping', `Invalid or duplicate source column index: ${raw.sourceIndex}`);
    }
    seenIndices.add(sourceIndex);

    const columnName = validateSqlIdentifier(String(raw.columnName || ''), 'column');
    if (seenNames.has(columnName)) {
      throw new CsvValidationError(
        'duplicate_column',
        `Duplicate target column name "${columnName}". Every column in a dataset table must have a unique name.`,
        undefined,
        sourceIndex + 1,
        columnName,
      );
    }
    seenNames.add(columnName);

    const type = String(raw.type || '') as CsvColumnType;
    if (!CSV_COLUMN_TYPES.includes(type)) {
      throw new CsvValidationError(
        'invalid_column_type',
        `Unsupported column type "${type}" for column "${columnName}". Choose text, integer, decimal, boolean, or date.`,
        undefined,
        sourceIndex + 1,
        columnName,
      );
    }

    validated.push({
      sourceIndex,
      sourceName: typeof raw.sourceName === 'string' ? raw.sourceName : columnName,
      columnName,
      type,
      nullable: raw.nullable !== false,
    });
  }

  return validated.sort((a, b) => a.sourceIndex - b.sourceIndex);
}
