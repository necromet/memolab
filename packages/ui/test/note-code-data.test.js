import assert from 'node:assert/strict';
import test from 'node:test';
import { highlightNoteCode, normalizeCodeLanguage } from '../note-code-data.js';

const plainText = node => node.type === 'text' ? node.value : node.children.map(plainText).join('');
const hasToken = (node, token) => node.properties?.className?.includes(token) || node.children?.some(child => hasToken(child, token));

test('SQL and language aliases highlight without changing the original source', () => {
  const sql = "-- Monthly revenue\nSELECT region, SUM(revenue) AS total\nFROM sales\nWHERE status = 'paid' AND revenue > 100\nGROUP BY region;\n";
  for (const language of ['sql', 'SQL', 'postgresql', 'language-pgsql']) {
    const result = highlightNoteCode(sql, language);
    assert.equal(result.language, 'sql');
    assert.equal(result.label, 'SQL');
    assert.equal(plainText(result.tree), sql);
    for (const token of ['hljs-keyword', 'hljs-comment', 'hljs-string', 'hljs-number']) assert.ok(hasToken(result.tree, token), token);
  }
  assert.equal(normalizeCodeLanguage('language-TSX'), 'typescript');
  assert.equal(highlightNoteCode('const count = 2;', 'js').label, 'JavaScript');
  assert.equal(highlightNoteCode('def greet(name):\n  return "Hello " + name', 'py').label, 'Python');
});

test('automatic and unsupported-language rendering preserves text and executable-looking strings', () => {
  const automatic = highlightNoteCode('SELECT region FROM sales WHERE total > 10;');
  assert.equal(automatic.language, 'sql');
  assert.ok(hasToken(automatic.tree, 'hljs-keyword'));
  const source = '<script>window.attack = true</script>\n  spacing\n';
  for (const language of ['plaintext', 'unknown-language']) {
    const result = highlightNoteCode(source, language);
    assert.equal(result.language, 'plaintext');
    assert.equal(plainText(result.tree), source);
  }
  assert.equal(plainText(highlightNoteCode('', null).tree), '');
});
