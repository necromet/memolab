import { common, createLowlight } from 'lowlight';

export const noteLowlight = createLowlight(common);
noteLowlight.registerAlias({ sql: ['postgres', 'postgresql', 'pgsql', 'sqlite', 'mysql'], typescript: ['tsx'], javascript: ['jsx'] });

export const NOTE_CODE_LANGUAGES = [
  ['auto', 'Auto detect'], ['plaintext', 'Plain text'], ['javascript', 'JavaScript'],
  ['typescript', 'TypeScript'], ['python', 'Python'], ['sql', 'SQL'], ['json', 'JSON'],
  ['html', 'HTML'], ['css', 'CSS'], ['bash', 'Shell'], ['yaml', 'YAML'],
  ['markdown', 'Markdown'], ['java', 'Java'], ['go', 'Go'], ['rust', 'Rust'],
  ['cpp', 'C++'], ['r', 'R'],
].map(([value, label]) => ({ value, label }));

export function normalizeCodeLanguage(language) {
  const value = String(language || 'auto').toLowerCase().replace(/^language-/, '');
  return ({ js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', postgres: 'sql', postgresql: 'sql', pgsql: 'sql', mysql: 'sql', sqlite: 'sql', sh: 'bash', shell: 'bash', yml: 'yaml', xml: 'html', text: 'plaintext', txt: 'plaintext' })[value] || value;
}

export function highlightNoteCode(code, language) {
  const value = String(code ?? '');
  const requested = normalizeCodeLanguage(language);
  let tree;
  if (requested === 'auto' && value.trim()) {
    tree = noteLowlight.highlightAuto(value, { subset: ['javascript', 'typescript', 'python', 'sql', 'json', 'xml', 'css', 'bash', 'yaml'] });
  } else if (noteLowlight.registered(requested)) {
    tree = noteLowlight.highlight(requested, value);
  }
  const resolved = normalizeCodeLanguage(tree?.data?.language || 'plaintext');
  const label = NOTE_CODE_LANGUAGES.find(item => item.value === resolved)?.label || resolved;
  return { language: resolved, label, tree: tree || { type: 'root', children: [{ type: 'text', value }] } };
}
