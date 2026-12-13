import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveLabTitle } from '../../hooks/useLabDocumentTitle.js';

test('resolveLabTitle formats Memolab titles across public and workspace routes', () => {
  assert.equal(resolveLabTitle({ pathname: '/', currentMode: null }), 'Memolab');
  assert.equal(resolveLabTitle({ pathname: '/features', currentMode: null }), 'Features - Memolab');
  assert.equal(resolveLabTitle({ pathname: '/about', currentMode: null }), 'About - Memolab');
  assert.equal(resolveLabTitle({ pathname: '/docs', currentMode: null }), 'Quick Start - Memolab');
  assert.equal(resolveLabTitle({ pathname: '/login', currentMode: null }), 'Sign in - Memolab');
  assert.equal(resolveLabTitle({ pathname: '/settings', currentMode: 'settings' }), 'Settings - Memolab');
  assert.equal(resolveLabTitle({ pathname: '/notes', currentMode: 'notes' }), 'Memos - Memolab');
  assert.equal(
    resolveLabTitle({ pathname: '/notes/abc', currentMode: 'notes', noteTitle: 'Quarterly Cohort Analysis' }),
    'Quarterly Cohort Analysis - Memos - Memolab',
  );
  assert.equal(
    resolveLabTitle({ pathname: '/storage', currentMode: 'storage', storageTitle: 'Datasets' }),
    'Datasets - Storage - Memolab',
  );
});
