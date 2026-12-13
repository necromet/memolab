import assert from 'node:assert/strict';
import test from 'node:test';
import { THEME_PRESETS } from '../../constants';
import { cn } from '../../lib/utils';

function luminance(hex: string) {
  const values = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return values[0] * .2126 + values[1] * .7152 + values[2] * .0722;
}

test('informative muted text remains readable on both interface surfaces in every theme', () => {
  for (const theme of THEME_PRESETS) for (const mode of ['light', 'dark'] as const) {
    for (const foreground of ['--text-400', '--text-500']) for (const background of ['--bg-100', '--bg-200']) {
      const [low, high] = [luminance(theme[mode][foreground]), luminance(theme[mode][background])].sort((a, b) => a - b);
      assert.ok((high + .05) / (low + .05) >= 4.5, `${theme.id}/${mode}: ${foreground} on ${background}`);
    }
  }
});

test('the 21 additional theme presets have readable accents', () => {
  const presets = THEME_PRESETS.filter(preset => preset.preferredMode);
  assert.equal(presets.length, 21);
  for (const preset of presets) {
    for (const mode of ['light', 'dark'] as const) {
      const rgb = preset.neon![mode].primary.rgb.split(', ').map(Number);
      const foreground = '#' + rgb.map(channel => channel.toString(16).padStart(2, '0')).join('');
      for (const surface of ['--bg-100', '--bg-200']) {
        const [low, high] = [luminance(foreground), luminance(preset[mode][surface])].sort((a, b) => a - b);
        assert.ok((high + .05) / (low + .05) >= 4.5, `${preset.id}/${mode}: accent on ${surface}`);
      }
    }
  }
});

test('semantic typography and text color survive class merging independently', () => {
  assert.equal(cn('text-ui-label', 'text-primary-foreground'), 'text-ui-label text-primary-foreground');
  assert.equal(cn('text-ui-meta text-ui-label', 'text-[var(--text-300)]'), 'text-ui-label text-[var(--text-300)]');
  assert.equal(cn('text-ui-label', 'text-xs text-red-500'), 'text-xs text-red-500');
});

test('daisyUI size, style, and color modifiers merge cleanly per conflict group', () => {
  assert.equal(cn('btn-sm btn-primary', 'btn-xs btn-outline'), 'btn-primary btn-xs btn-outline');
  assert.equal(cn('btn-soft btn-primary', 'btn-outline btn-error'), 'btn-outline btn-error');
  assert.equal(cn('badge-sm badge-primary', 'badge-lg badge-success'), 'badge-lg badge-success');
});
