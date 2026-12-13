import React from 'react';
import {
  SiJavascript, SiTypescript, SiPython, SiHtml5, SiCss, SiGnubash,
  SiJson, SiYaml, SiMarkdown, SiGo, SiRust, SiCplusplus, SiR,
  SiReact, SiNodedotjs, SiPostgresql, SiFlask, SiLangchain, SiLanggraph,
  SiStreamlit, SiPlotly, SiPaddlepaddle, SiApachesuperset, SiLangflow,
  SiTailwindcss, SiVite, SiDocker, SiFigma, SiGithub,
  SiAnthropic, SiGooglegemini, SiDeepseek, SiXiaomi, SiPhp, SiRuby, SiLua,
} from 'react-icons/si';
import { FaJava } from 'react-icons/fa';
import { RiOpenaiFill, RiLinkedinFill } from 'react-icons/ri';
import { Code2, Database, File, FileText, FileJson, FileCode, FileSpreadsheet, FileImage, FileArchive, WandSparkles, Sparkles, Mail, ChartNoAxesCombined } from 'lucide-react';

const identities = {
  javascript: [SiJavascript, '#9c7900', '#f7df1e'],
  typescript: [SiTypescript, '#3178c6', '#6aaff0'],
  python: [SiPython, '#3776ab', '#69a9d9'],
  html: [SiHtml5, '#d84920', '#f47754'],
  css: [SiCss, '#663399', '#b793e0'],
  bash: [SiGnubash, '#3c723a', '#88ba71'],
  json: [SiJson], yaml: [SiYaml], markdown: [SiMarkdown],
  java: [FaJava, '#b34729', '#ed9269'],
  go: [SiGo, '#007d9c', '#00add8'], rust: [SiRust],
  cpp: [SiCplusplus, '#00599c', '#77b9ea'], r: [SiR, '#276dc3', '#8cb8ed'],
  react: [SiReact, '#087d9b', '#61dafb'], node: [SiNodedotjs, '#417e38', '#83cd29'],
  postgresql: [SiPostgresql, '#336791', '#83b5df'], sql: [Database],
  flask: [SiFlask], langchain: [SiLangchain], langgraph: [SiLanggraph],
  streamlit: [SiStreamlit, '#c8323c', '#ff6c74'], plotly: [SiPlotly, '#3f4f75', '#9caad6'],
  paddleocr: [SiPaddlepaddle, '#1464e6', '#74a7ff'],
  superset: [SiApachesuperset, '#178ca4', '#64c1d2'], langflow: [SiLangflow],
  tableau: [ChartNoAxesCombined],
  tailwind: [SiTailwindcss, '#087e91', '#38bdf8'], vite: [SiVite, '#7c4dff', '#ad91ff'],
  docker: [SiDocker, '#1675bd', '#68b7ef'], figma: [SiFigma],
  php: [SiPhp, '#606791', '#a7afe0'], ruby: [SiRuby, '#bd2228', '#ed7075'], lua: [SiLua, '#25258e', '#9d9de9'],
  github: [SiGithub], linkedin: [RiLinkedinFill, '#0a66c2', '#64a8ec'], email: [Mail],
  openai: [RiOpenaiFill], anthropic: [SiAnthropic], google: [SiGooglegemini, '#4285f4', '#91b7ff'],
  deepseek: [SiDeepseek, '#4169e1', '#92acff'], mimo: [SiXiaomi, '#d95700', '#ff9a55'],
  auto: [WandSparkles], plaintext: [FileText],
};

const aliases = {
  js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python',
  html5: 'html', xml: 'html', css3: 'css', shell: 'bash', sh: 'bash', yml: 'yaml', md: 'markdown',
  cplusplus: 'cpp', 'c++': 'cpp', ccpp: 'cpp', golang: 'go', rlang: 'r',
  reactjs: 'react', reactnative: 'react', nodejs: 'node', nodedotjs: 'node',
  postgres: 'postgresql', pgsql: 'postgresql', paddlepaddle: 'paddleocr',
  apachesuperset: 'superset', tailwindcss: 'tailwind', text: 'plaintext', txt: 'plaintext',
  mimodirect: 'mimo', xiaomi: 'mimo', claude: 'anthropic', gemini: 'google', chatgpt: 'openai',
};

function identityKey(value) {
  const key = String(value || '').toLowerCase().replace(/^language-/, '').replace(/[\s._-]/g, '');
  return Object.hasOwn(aliases, key) ? aliases[key] : key;
}

function IdentityGlyph({ identity, definition, size = 16, className = '', monochrome = false }) {
  const [Icon, light, dark = light] = definition;
  return <Icon size={size} aria-hidden="true" focusable="false" data-identity={identity}
    className={`identity-icon ${className}`} style={monochrome ? undefined : { '--identity-light': light, '--identity-dark': dark }} />;
}

export function TechnologyIcon({ name, ...props }) {
  const key = identityKey(name);
  return <IdentityGlyph identity={key || 'code'} definition={Object.hasOwn(identities, key) ? identities[key] : [Code2]} {...props} />;
}

export function ProviderIcon({ provider, modelId, ...props }) {
  let key = identityKey(provider);
  // A declared provider is authoritative. Legacy pickers can use known model prefixes.
  if (!key) {
    const id = String(modelId || '').toLowerCase().replace(/^[^/]+\//, '');
    key = /^(gpt-|o[1-9](?:-|$))/.test(id) ? 'openai' : id.startsWith('claude-') ? 'anthropic' : id.startsWith('gemini-') ? 'google' : id.startsWith('deepseek-') ? 'deepseek' : id.startsWith('mimo-') ? 'mimo' : '';
  }
  const known = ['openai', 'anthropic', 'google', 'deepseek', 'mimo'].includes(key);
  return <IdentityGlyph identity={known ? key : 'provider'} definition={known ? identities[key] : [Sparkles]} {...props} />;
}

export function FileFormatIcon({ format, filename, ...props }) {
  const key = String(format || filename?.split('.').pop() || '').toLowerCase().replace(/^\./, '');
  const Icon = ['json', 'yaml', 'yml'].includes(key) ? FileJson : ['csv', 'xls', 'xlsx'].includes(key) ? FileSpreadsheet :
    ['html', 'htm', 'css', 'js', 'jsx', 'ts', 'tsx', 'py'].includes(key) ? FileCode :
    ['pdf', 'md', 'markdown', 'txt', 'doc', 'docx'].includes(key) ? FileText :
    ['png', 'jpg', 'jpeg', 'webp', 'svg'].includes(key) ? FileImage : ['zip', 'gz', 'tar'].includes(key) ? FileArchive : File;
  return <IdentityGlyph identity={key || 'file'} definition={[Icon]} {...props} />;
}

export function LinkDestinationIcon({ href, ...props }) {
  let key;
  if (typeof href !== 'string') return null;
  if (/^mailto:/i.test(href)) key = 'email';
  else {
    try {
      const url = new URL(href);
      if (!['http:', 'https:'].includes(url.protocol)) return null;
      const host = url.hostname.toLowerCase();
      for (const [domain, identity] of [['github.com', 'github'], ['linkedin.com', 'linkedin'], ['figma.com', 'figma']]) {
        if (host === domain || host.endsWith(`.${domain}`)) { key = identity; break; }
      }
    } catch { return null; }
  }
  return key ? <IdentityGlyph identity={key} definition={identities[key]} {...props} /> : null;
}
