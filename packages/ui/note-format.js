const CURRENCY_SYMBOLS = {
  usd: '$',
  eur: '€',
  gbp: '£',
  idr: 'Rp ',
  aud: 'A$',
  cad: 'C$',
  jpy: '¥',
  cny: '¥',
  inr: '₹',
  krw: '₩',
  sgd: 'S$',
  brl: 'R$',
  sek: 'kr',
};

const COMPACT_UNITS = {
  k: { divisor: 1e3, suffix: 'k' },
  m: { divisor: 1e6, suffix: 'M' },
  b: { divisor: 1e9, suffix: 'B' },
  t: { divisor: 1e12, suffix: 'T' },
};

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const DATE_FORMAT_PRESETS = new Set([
  'date',
  'yyyymmdd',
  'shortdate',
  'longdate',
  'fulldate',
  'mmm_yyyy',
  'mmm-yy',
  'yyyy',
  'mmm',
  'mmmm',
  'ddd',
  'dddd',
  'quarter',
  'qq',
  'mdy',
  'dmy',
  'hms',
]);

export const NOTE_FORMAT_PRESETS = [
  { group: 'General', value: '', label: 'Auto' },
  { group: 'Numbers', value: 'num0', label: 'Integer (1,234)' },
  { group: 'Numbers', value: 'num1', label: '1 decimal (1,234.5)' },
  { group: 'Numbers', value: 'num2', label: '2 decimals (1,234.56)' },
  { group: 'Numbers', value: 'num0k', label: 'Compact K (12k)' },
  { group: 'Numbers', value: 'num1m', label: 'Compact M (1.2M)' },
  { group: 'Numbers', value: 'num1b', label: 'Compact B (1.2B)' },
  { group: 'Numbers', value: 'id', label: 'ID (unformatted)' },
  { group: 'Numbers', value: 'mult1', label: 'Multiplier (2.4x)' },
  { group: 'Currency', value: 'usd0', label: 'USD ($1,234)' },
  { group: 'Currency', value: 'usd2', label: 'USD cents ($1,234.56)' },
  { group: 'Currency', value: 'usd0k', label: 'USD K ($12k)' },
  { group: 'Currency', value: 'usd1m', label: 'USD M ($1.2M)' },
  { group: 'Currency', value: 'eur0', label: 'EUR (€1,234)' },
  { group: 'Currency', value: 'gbp0', label: 'GBP (£1,234)' },
  { group: 'Currency', value: 'idr0', label: 'IDR (Rp 1,234)' },
  { group: 'Currency', value: 'idr1m', label: 'IDR M (Rp 1.2M)' },
  { group: 'Percent', value: 'pct0', label: 'Percent (45%)' },
  { group: 'Percent', value: 'pct1', label: 'Percent 1dp (45.2%)' },
  { group: 'Percent', value: 'pct2', label: 'Percent 2dp (45.25%)' },
  { group: 'Dates', value: 'yyyymmdd', label: 'ISO Date (2026-03-15)' },
  { group: 'Dates', value: 'shortdate', label: 'Short Date (Mar 15/26)' },
  { group: 'Dates', value: 'longdate', label: 'Long Date (March 15, 2026)' },
  { group: 'Dates', value: 'mmm_yyyy', label: 'Month Year (Mar 2026)' },
  { group: 'Dates', value: 'quarter', label: 'Quarter (2026-Q1)' },
];

export function toNumericValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Wall-clock safe date parser ported from Evidence's standardizeDateString:
 * avoids UTC-to-local midnight shifts for date-only ISO strings like "2026-03-15".
 */
export function parseNoteDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (Math.abs(value) >= 1e11) {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return null;
      return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
    }
    if (Number.isInteger(value) && value >= 1900 && value <= 2100) {
      return new Date(value, 0, 1);
    }
    return null;
  }
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;

  // YYYY-MM (month string like '2026-03')
  const ymMatch = raw.match(/^(\d{4})-(\d{2})$/);
  if (ymMatch) {
    return new Date(Number(ymMatch[1]), Number(ymMatch[2]) - 1, 1);
  }

  // ISO date / datetime wall-clock extraction
  let normalized = raw;
  const parts = normalized.split(' ');
  if (parts.length > 2) normalized = `${parts[0]} ${parts[1]}`;
  if (!normalized.includes(':')) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
      const [y, m, d] = normalized.split('-').map(Number);
      return new Date(y, m - 1, d);
    }
  }
  normalized = normalized.replace(/\.([^\sZ+-]+)/, '').replace(/Z$/i, '').replace(/[+-]\d{2}:?\d{2}$/, '').replace(' ', 'T');
  const isoMatch = normalized.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (isoMatch) {
    return new Date(
      Number(isoMatch[1]),
      Number(isoMatch[2]) - 1,
      Number(isoMatch[3]),
      Number(isoMatch[4] || 0),
      Number(isoMatch[5] || 0),
      Number(isoMatch[6] || 0),
    );
  }
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function pad2(num) {
  return String(num).padStart(2, '0');
}

function formatDateWithCode(date, code) {
  const year = date.getFullYear();
  const monthIdx = date.getMonth();
  const day = date.getDate();
  const dayOfWeek = date.getDay();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = date.getSeconds();
  const yy = String(year).slice(-2);
  const quarter = Math.floor(monthIdx / 3) + 1;

  switch (code) {
    case 'date':
    case 'yyyymmdd':
    case 'yyyy-mm-dd':
      return `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`;
    case 'shortdate':
      return `${SHORT_MONTHS[monthIdx]} ${day}/${yy}`;
    case 'longdate':
      return `${LONG_MONTHS[monthIdx]} ${day}, ${year}`;
    case 'fulldate':
      return `${LONG_DAYS[dayOfWeek]}, ${LONG_MONTHS[monthIdx]} ${day}, ${year}`;
    case 'mmm_yyyy':
      return `${SHORT_MONTHS[monthIdx]} ${year}`;
    case 'mmm-yy':
      return `${SHORT_MONTHS[monthIdx]}-${yy}`;
    case 'yyyy':
      return String(year);
    case 'mmm':
      return SHORT_MONTHS[monthIdx];
    case 'mmmm':
      return LONG_MONTHS[monthIdx];
    case 'ddd':
      return SHORT_DAYS[dayOfWeek];
    case 'dddd':
      return LONG_DAYS[dayOfWeek];
    case 'quarter':
      return `${year}-Q${quarter}`;
    case 'qq':
      return `Q${quarter}`;
    case 'mdy':
      return `${monthIdx + 1}/${day}/${yy}`;
    case 'dmy':
      return `${day}/${monthIdx + 1}/${yy}`;
    case 'hms': {
      const ampm = hours >= 12 ? 'PM' : 'AM';
      const h12 = hours % 12 || 12;
      return `${h12}:${pad2(minutes)}:${pad2(seconds)} ${ampm}`;
    }
    default:
      return `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`;
  }
}

function formatGroupedNumber(absValue, decimals, decimalSeparator = '.') {
  const thousandsSeparator = decimalSeparator === ',' ? '.' : ',';
  const rounded = decimals > 0 && absValue > 0 && absValue < 1e15
    ? Math.round((absValue + Number.EPSILON * Math.max(1, absValue)) * 10 ** decimals) / 10 ** decimals
    : absValue;
  const fixed = rounded.toFixed(decimals);
  const [intPart, fracPart] = fixed.split('.');
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, thousandsSeparator);
  return fracPart !== undefined ? `${groupedInt}${decimalSeparator}${fracPart}` : groupedInt;
}

function resolveAutoPreset(base, value, range) {
  const magnitude = Math.abs(range?.max != null ? Math.max(Math.abs(range.max), Math.abs(range.min ?? 0)) : value);
  if (value === 0) return `${base}0`;
  if (base === 'pct') {
    if (magnitude < 0.1) return 'pct2';
    if (magnitude < 1) return 'pct1';
    return 'pct0';
  }
  if (magnitude >= 1e12) return `${base}1t`;
  if (magnitude >= 1e9) return `${base}1b`;
  if (magnitude >= 1e6) return `${base}1m`;
  if (magnitude >= 1e4) return `${base}0k`;
  if (magnitude < 10 && !Number.isInteger(value)) return `${base}2`;
  if (magnitude < 100 && !Number.isInteger(value)) return `${base}1`;
  return `${base}0`;
}

function formatCustomNumericCode(num, formatCode, decimalSeparator) {
  const normalized = formatCode.replace(/'/g, '"').trim();
  const isPercent = normalized.includes('%');
  let working = normalized.replace(/%/g, '');

  // Extract quoted prefix and suffix
  let prefix = '';
  let suffix = '';
  const prefixMatch = working.match(/^("([^"]*)"|[$€£¥₹₩])\s*/);
  if (prefixMatch) {
    prefix = prefixMatch[2] !== undefined ? prefixMatch[2] : prefixMatch[1];
    working = working.slice(prefixMatch[0].length);
  }
  const suffixMatch = working.match(/\s*("([^"]*)"|x|k|M|B|T)$/);
  if (suffixMatch) {
    suffix = suffixMatch[2] !== undefined ? suffixMatch[2] : suffixMatch[1];
    working = working.slice(0, working.length - suffixMatch[0].length);
  }

  // Trailing commas in Excel/SSF divide by 1000 per comma
  const trailingCommas = (working.match(/,+$/) || [''])[0].length;
  working = working.replace(/,+$/, '');

  const hasGrouping = working.includes(',');
  const dotIdx = working.indexOf('.');
  const decimals = dotIdx >= 0 ? (working.slice(dotIdx + 1).match(/[0#]/g) || []).length : 0;

  let scaled = isPercent ? num * 100 : num;
  if (trailingCommas > 0) scaled /= 1000 ** trailingCommas;

  const sign = scaled < 0 ? '-' : '';
  const absVal = Math.abs(scaled);
  const formattedDigits = hasGrouping
    ? formatGroupedNumber(absVal, decimals, decimalSeparator)
    : absVal.toFixed(decimals).replace('.', decimalSeparator);

  return `${sign}${prefix}${formattedDigits}${isPercent ? '%' : ''}${suffix}`;
}

/**
 * Formats a value using Evidence-compatible presets or spreadsheet-style format codes.
 */
export function formatNoteValue(value, formatCode, options = {}) {
  const { fallback = '', range, decimalSeparator = '.' } = options;

  if (value === null || value === undefined) return fallback;
  if (value === 'Total') return 'Total';

  const codeRaw = typeof formatCode === 'string' ? formatCode.trim() : '';
  if (!codeRaw) {
    if (typeof value === 'object') {
      if (value instanceof Date) return formatDateWithCode(value, 'date');
      return JSON.stringify(value);
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return fallback;
      const decimals = Number.isInteger(value) ? 0 : Math.min(2, (String(value).split('.')[1] || '').length);
      return `${value < 0 ? '-' : ''}${formatGroupedNumber(Math.abs(value), decimals, decimalSeparator)}`;
    }
    return String(value);
  }

  const code = codeRaw.toLowerCase();

  // Special date part numbers (month 1-12 for mmm/mmmm, weekday 1-7 for ddd/dddd)
  if (DATE_FORMAT_PRESETS.has(code) || code === 'yyyy-mm-dd') {
    const numVal = toNumericValue(value);
    if ((code === 'ddd' || code === 'dddd') && numVal !== null && Number.isInteger(numVal) && numVal >= 1 && numVal <= 7) {
      return code === 'ddd' ? SHORT_DAYS[numVal - 1] : LONG_DAYS[numVal - 1];
    }
    if ((code === 'mmm' || code === 'mmmm') && numVal !== null && Number.isInteger(numVal) && numVal >= 1 && numVal <= 12) {
      return code === 'mmm' ? SHORT_MONTHS[numVal - 1] : LONG_MONTHS[numVal - 1];
    }
    const parsedDate = parseNoteDate(value);
    if (parsedDate) return formatDateWithCode(parsedDate, code);
    return String(value);
  }

  // Raw unformatted ID
  if (code === 'id') {
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  const num = toNumericValue(value);
  if (num === null) {
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  // Scientific notation
  if (code === 'sci') {
    return num.toExponential(2).toUpperCase();
  }

  // Multiplier (mult, mult0, mult1, mult2)
  const multMatch = code.match(/^mult([0-4])?$/);
  if (multMatch) {
    const decimals = multMatch[1] !== undefined ? Number(multMatch[1]) : 1;
    return `${num < 0 ? '-' : ''}${formatGroupedNumber(Math.abs(num), decimals, decimalSeparator)}x`;
  }

  // Resolve auto base presets like 'usd', 'eur', 'gbp', 'idr', 'num', 'pct'
  let resolved = code;
  if (resolved === 'num' || resolved === 'pct' || Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOLS, resolved)) {
    resolved = resolveAutoPreset(resolved, num, range);
  }

  // Percentage (pct0..pct4)
  const pctMatch = resolved.match(/^pct([0-4])$/);
  if (pctMatch) {
    const decimals = Number(pctMatch[1]);
    const scaled = num * 100;
    const sign = scaled < 0 ? '-' : '';
    return `${sign}${formatGroupedNumber(Math.abs(scaled), decimals, decimalSeparator)}%`;
  }

  // Numbers (num0..num4, num0k..num2t)
  const numMatch = resolved.match(/^num([0-4])([kmbt])?$/);
  if (numMatch) {
    let decimals = Number(numMatch[1]);
    const unitKey = numMatch[2];
    const unit = unitKey && num !== 0 ? COMPACT_UNITS[unitKey] : null;
    if (unitKey && num === 0) decimals = 0;
    const scaled = unit ? num / unit.divisor : num;
    const sign = scaled < 0 ? '-' : '';
    return `${sign}${formatGroupedNumber(Math.abs(scaled), decimals, decimalSeparator)}${unit ? unit.suffix : ''}`;
  }

  // Currencies (usd0, usd2, usd0k, usd1m, eur0, gbp2, idr0, idr1m, ...)
  const curMatch = resolved.match(/^([a-z]{3})([0-4])([kmbt])?$/);
  if (curMatch && Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOLS, curMatch[1])) {
    const symbol = CURRENCY_SYMBOLS[curMatch[1]];
    let decimals = Number(curMatch[2]);
    const unitKey = curMatch[3];
    const unit = unitKey && num !== 0 ? COMPACT_UNITS[unitKey] : null;
    if (unitKey && num === 0) decimals = 0;
    const scaled = unit ? num / unit.divisor : num;
    const sign = scaled < 0 ? '-' : '';
    return `${sign}${symbol}${formatGroupedNumber(Math.abs(scaled), decimals, decimalSeparator)}${unit ? unit.suffix : ''}`;
  }

  // Fallback: custom Excel/SSF-style format string
  if (/[0#%]/.test(codeRaw)) {
    return formatCustomNumericCode(num, codeRaw, decimalSeparator);
  }

  return String(value);
}

export const formatValue = formatNoteValue;

/**
 * Formats a comparison delta with explicit '+' or '−' sign so direction is never color-only.
 */
export function formatDeltaValue(value, formatCode = 'pct1', options = {}) {
  const num = toNumericValue(value);
  if (num === null) return options.fallback ?? '—';
  const formatted = formatNoteValue(Math.abs(num), formatCode, options);
  if (num > 0) return `+${formatted}`;
  if (num < 0) return `−${formatted}`;
  return formatted;
}

/**
 * Suggests a sensible Evidence format preset from a column name and sample values.
 */
export function inferColumnFormat(columnName, sampleValues = []) {
  const name = String(columnName || '').toLowerCase();
  if (name === 'id' || name.endsWith('_id')) return 'id';
  if (/(?:pct|percent|rate|ratio|margin|share|ctr|conversion|growth|delta|change)/.test(name)) return 'pct1';
  if (/(?:idr|rupiah)/.test(name)) return 'idr0';
  if (/(?:eur|euro)/.test(name)) return 'eur0';
  if (/(?:gbp|pound)/.test(name)) return 'gbp0';
  if (/(?:usd|price|revenue|sales|cost|spend|mrr|arr|ltv|gmv|amount|budget|profit)/.test(name)) return 'usd0';
  if (/(?:date|created_at|updated_at|timestamp|day)/.test(name)) {
    const hasDate = sampleValues.some(v => parseNoteDate(v) !== null);
    if (hasDate) return 'yyyymmdd';
  }
  return '';
}
