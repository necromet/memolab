import React, { forwardRef, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Settings2, WrapText } from 'lucide-react';
import { highlightNoteCode, normalizeCodeLanguage, NOTE_CODE_LANGUAGES } from './note-code-data.js';
import { NotePopover, NoteCopyButton, NoteSelect } from './note-controls.jsx';
import { TechnologyIcon } from './identity-icons.jsx';

const languageOptions = NOTE_CODE_LANGUAGES.map(option => ({ ...option, icon: <TechnologyIcon name={option.value} size={15} /> }));

function tokens(node, key) {
  if (node.type === 'text') return node.value;
  if (node.type === 'root') return node.children.map(tokens);
  return <span key={key} className={node.properties?.className?.join(' ')}>{node.children?.map(tokens)}</span>;
}

export function HighlightedCode({ code, language, className = '' }) {
  const result = useMemo(() => highlightNoteCode(code, language), [code, language]);
  return <code className={`hljs language-${result.language} ${className}`}>{tokens(result.tree)}</code>;
}

export function NoteCodeToolbar({ code, language, wrap, onWrapChange, collapsed, onToggleCollapse, onLanguageChange }) {
  const info = useMemo(() => highlightNoteCode(code, language), [code, language]);
  const selectId = useId();
  const selected = normalizeCodeLanguage(language);
  return <div className="note-code-toolbar" contentEditable={onLanguageChange ? false : undefined}>
    <div className="note-code-caption">
      {onToggleCollapse && <button type="button" className="note-control" aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${info.label} code`} aria-expanded={!collapsed} onClick={onToggleCollapse}>{collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button>}
      <TechnologyIcon name={selected === 'auto' ? info.language : language || info.language} size={14} />
      <span>{info.label}</span><span className="note-code-line-count">{code.split('\n').length} {code.split('\n').length === 1 ? 'line' : 'lines'}</span>
    </div>
    <div className="note-code-actions">
      <NoteCopyButton text={code} label={`Copy ${info.label} code`} />
      <NotePopover label={`${info.label} code options`} trigger={<button type="button" className="note-control" aria-label={`${info.label} code options`} title="Code options"><Settings2 size={14} /></button>}>
        {onLanguageChange && <label className="note-option" htmlFor={selectId}>Language<NoteSelect id={selectId} label="Language" value={NOTE_CODE_LANGUAGES.some(item => item.value === selected) ? selected : 'plaintext'} onValueChange={onLanguageChange} options={languageOptions} /></label>}
        <label className="note-option-check"><WrapText size={15} /><span>Wrap long lines</span><input type="checkbox" checked={wrap} onChange={event => onWrapChange(event.target.checked)} /></label>
        <p className="note-option-hint">Copy keeps the original spacing and line breaks.</p>
      </NotePopover>
    </div>
  </div>;
}

export function NoteCodeBlock({ code, language }) {
  const [wrap, setWrap] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  return <div className="note-code-frame" data-code-wrap={wrap}>
    <NoteCodeToolbar code={code} language={language} wrap={wrap} onWrapChange={setWrap} collapsed={collapsed} onToggleCollapse={() => setCollapsed(value => !value)} />
    <pre className="note-code-body" hidden={collapsed}><HighlightedCode code={code} language={language} /></pre>
  </div>;
}

/** A native textarea preserves selection, IME and undo while a matching layer paints tokens. */
export const HighlightedCodeInput = forwardRef(function HighlightedCodeInput({ value, language, onChange, onKeyDown, placeholder, minHeight = 80, ...props }, forwardedRef) {
  const input = useRef(null);
  const mirror = useRef(null);
  const syncScroll = () => {
    if (!mirror.current || !input.current) return;
    mirror.current.scrollTop = input.current.scrollTop;
    mirror.current.scrollLeft = input.current.scrollLeft;
  };
  useLayoutEffect(() => {
    if (!input.current) return;
    input.current.style.height = 'auto';
    input.current.style.height = `${Math.min(360, Math.max(minHeight, input.current.scrollHeight))}px`;
    syncScroll();
  }, [value, minHeight]);
  return <div className="note-code-input">
    <pre ref={mirror} aria-hidden="true" className="note-code-mirror font-mono"><HighlightedCode code={`${value}\n`} language={language} /></pre>
    <textarea {...props} ref={element => { input.current = element; if (typeof forwardedRef === 'function') forwardedRef(element); else if (forwardedRef) forwardedRef.current = element; }}
      value={value} onChange={onChange} onKeyDown={onKeyDown} onScroll={syncScroll} placeholder={placeholder} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" className="note-code-textarea font-mono" />
  </div>;
});
