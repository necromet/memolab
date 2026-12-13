import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatDeltaValue,
  formatNoteValue,
  inferColumnFormat,
  parseNoteDate,
} from '../note-format.js';

test('formatNoteValue formats currencies including compact units and IDR', () => {
  assert.equal(formatNoteValue(1250, 'usd0'), '$1,250');
  assert.equal(formatNoteValue(1250.5, 'usd2'), '$1,250.50');
  assert.equal(formatNoteValue(48200, 'usd0k'), '$48k');
  assert.equal(formatNoteValue(1450000, 'usd1m'), '$1.5M');
  assert.equal(formatNoteValue(-950, 'usd0'), '-$950');
  assert.equal(formatNoteValue(0, 'usd1m'), '$0');
  assert.equal(formatNoteValue(3200, 'eur0'), '€3,200');
  assert.equal(formatNoteValue(89.99, 'gbp2'), '£89.99');
  assert.equal(formatNoteValue(1500000, 'idr0'), 'Rp 1,500,000');
  assert.equal(formatNoteValue(2500000, 'idr1m'), 'Rp 2.5M');
});

test('formatNoteValue formats percentages and deltas cleanly', () => {
  assert.equal(formatNoteValue(0.456, 'pct0'), '46%');
  assert.equal(formatNoteValue(0.456, 'pct1'), '45.6%');
  assert.equal(formatNoteValue(0.0825, 'pct2'), '8.25%');
  assert.equal(formatNoteValue(0.15, 'pct'), '15.0%');
  assert.equal(formatDeltaValue(0.124, 'pct1'), '+12.4%');
  assert.equal(formatDeltaValue(-0.035, 'pct1'), '−3.5%');
  assert.equal(formatDeltaValue(0, 'pct1'), '0.0%');
});

test('formatNoteValue formats numbers, compact units, raw IDs, multipliers, and custom codes', () => {
  assert.equal(formatNoteValue(12345.67, 'num0'), '12,346');
  assert.equal(formatNoteValue(12345.67, 'num1'), '12,345.7');
  assert.equal(formatNoteValue(12345.67, 'num2'), '12,345.67');
  assert.equal(formatNoteValue(42000, 'num0k'), '42k');
  assert.equal(formatNoteValue(3750000, 'num1m'), '3.8M');
  assert.equal(formatNoteValue(2026001, 'id'), '2026001');
  assert.equal(formatNoteValue(2.45, 'mult1'), '2.5x');
  assert.equal(formatNoteValue(12500, 'sci'), '1.25E+4');
  assert.equal(formatNoteValue(1234.5, '$#,##0.0'), '$1,234.5');
  assert.equal(formatNoteValue(null, 'usd0', { fallback: '—' }), '—');
});

test('formatNoteValue formats wall-clock dates without timezone shift', () => {
  const parsed = parseNoteDate('2026-03-15');
  assert.ok(parsed instanceof Date);
  assert.equal(parsed.getFullYear(), 2026);
  assert.equal(parsed.getMonth(), 2);
  assert.equal(parsed.getDate(), 15);

  assert.equal(formatNoteValue('2026-03-15', 'yyyymmdd'), '2026-03-15');
  assert.equal(formatNoteValue('2026-03-15', 'shortdate'), 'Mar 15/26');
  assert.equal(formatNoteValue('2026-03-15', 'longdate'), 'March 15, 2026');
  assert.equal(formatNoteValue('2026-03-15', 'mmm_yyyy'), 'Mar 2026');
  assert.equal(formatNoteValue('2026-03', 'mmm_yyyy'), 'Mar 2026');
  assert.equal(formatNoteValue('2026-08-01', 'quarter'), '2026-Q3');
  assert.equal(formatNoteValue('2026-08-01', 'qq'), 'Q3');
  assert.equal(formatNoteValue(3, 'mmm'), 'Mar');
  assert.equal(formatNoteValue(2, 'ddd'), 'Mon');
});

test('inferColumnFormat suggests presets for common BI column names', () => {
  assert.equal(inferColumnFormat('order_id'), 'id');
  assert.equal(inferColumnFormat('conversion_rate'), 'pct1');
  assert.equal(inferColumnFormat('avg_price'), 'usd0');
  assert.equal(inferColumnFormat('revenue_idr'), 'idr0');
  assert.equal(inferColumnFormat('created_date', ['2026-01-01']), 'yyyymmdd');
  assert.equal(inferColumnFormat('neighborhood'), '');
});
