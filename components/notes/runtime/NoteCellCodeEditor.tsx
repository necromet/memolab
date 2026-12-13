import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap, placeholder as cmPlaceholder, drawSelection, highlightActiveLine } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, toggleComment } from '@codemirror/commands';
import { bracketMatching, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { autocompletion, completionKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { linter, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { sql as sqlLang, PostgreSQL } from '@codemirror/lang-sql';
import { python as pythonLang } from '@codemirror/lang-python';
import { tags as t } from '@lezer/highlight';
import type { TableCatalogEntry } from '../../../lib/notes/wasm/sandboxProtocol';

const darkHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.moduleKeyword], color: '#cba6f7' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#6c7086', fontStyle: 'italic' },
  { tag: [t.string, t.special(t.string)], color: '#a6e3a1' },
  { tag: [t.number, t.integer, t.float, t.bool], color: '#fab387' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#89b4fa' },
  { tag: [t.typeName, t.className, t.standard(t.name)], color: '#89b4fa' },
  { tag: [t.propertyName, t.attributeName], color: '#f9e2af' },
  { tag: [t.operator, t.punctuation], color: '#94a3b8' },
]);

const lightHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.moduleKeyword], color: '#8839ef' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#6c7086', fontStyle: 'italic' },
  { tag: [t.string, t.special(t.string)], color: '#40a02b' },
  { tag: [t.number, t.integer, t.float, t.bool], color: '#fe640b' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#1e66f5' },
  { tag: [t.typeName, t.className, t.standard(t.name)], color: '#1e66f5' },
  { tag: [t.propertyName, t.attributeName], color: '#df8e1d' },
  { tag: [t.operator, t.punctuation], color: '#64748b' },
]);

const DUCKDB_EXTRA_COMPLETIONS = [
  { label: 'GROUP BY ALL', type: 'keyword', detail: 'DuckDB shorthand' },
  { label: 'ORDER BY ALL', type: 'keyword', detail: 'DuckDB shorthand' },
  { label: 'EXCLUDE', type: 'keyword', detail: 'SELECT * EXCLUDE (col)' },
  { label: 'REPLACE', type: 'keyword', detail: 'SELECT * REPLACE (expr AS col)' },
  { label: 'SUMMARIZE', type: 'keyword', detail: 'DuckDB table profile' },
  { label: 'PIVOT', type: 'keyword', detail: 'DuckDB pivot' },
  { label: 'UNPIVOT', type: 'keyword', detail: 'DuckDB unpivot' },
  { label: 'DATE_TRUNC', type: 'function', detail: "DATE_TRUNC('month', col)" },
  { label: 'STRFTIME', type: 'function', detail: "STRFTIME(col, '%Y-%m-%d')" },
  { label: 'QUANTILE_CONT', type: 'function', detail: 'QUANTILE_CONT(col, 0.5)' },
  { label: 'LISTAGG', type: 'function', detail: 'String aggregation' },
  { label: 'COALESCE', type: 'function', detail: 'First non-null' },
];

function extractErrorLine(errorMessage?: string | null): number | null {
  if (!errorMessage) return null;
  const duckMatch = errorMessage.match(/LINE\s+(\d+)\s*:/i);
  if (duckMatch) return Number(duckMatch[1]);
  const pyMatch = errorMessage.match(/File\s+"<cell>",\s+line\s+(\d+)/i);
  if (pyMatch) return Number(pyMatch[1]);
  return null;
}

export interface NoteCellCodeEditorProps {
  language: 'sql' | 'python';
  value: string;
  onChange: (next: string) => void;
  onRun?: () => void;
  onRunAndNext?: () => void;
  tables?: TableCatalogEntry[];
  errorMessage?: string | null;
  placeholder?: string;
  ariaLabel: string;
  minHeight?: number;
  maxHeight?: number;
  readOnly?: boolean;
}

export const NoteCellCodeEditor: React.FC<NoteCellCodeEditorProps> = ({
  language,
  value,
  onChange,
  onRun,
  onRunAndNext,
  tables = [],
  errorMessage,
  placeholder,
  ariaLabel,
  minHeight = 76,
  maxHeight = 360,
  readOnly = false,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  const onRunNextRef = useRef(onRunAndNext);
  const tablesRef = useRef(tables);
  onChangeRef.current = onChange;
  onRunRef.current = onRun;
  onRunNextRef.current = onRunAndNext;
  tablesRef.current = tables;

  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : true,
  );

  const langCompartment = useMemo(() => new Compartment(), []);
  const themeCompartment = useMemo(() => new Compartment(), []);
  const readOnlyCompartment = useMemo(() => new Compartment(), []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const obs = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  const buildLanguageExtension = (lang: 'sql' | 'python', tableList: TableCatalogEntry[]) => {
    if (lang === 'sql') {
      const schema: Record<string, string[]> = {};
      for (const tbl of tableList) {
        schema[tbl.name] = tbl.columns.map((c) => c.name);
      }
      const duckCompletions = (context: CompletionContext): CompletionResult | null => {
        const word = context.matchBefore(/[\w$]+/);
        if (!word || (word.from === word.to && !context.explicit)) return null;
        const opts = [
          ...tableList.map((tbl) => ({
            label: tbl.name,
            type: 'type',
            detail: `${tbl.source}${tbl.rowCount != null ? ` · ${tbl.rowCount.toLocaleString()}r` : ''}`,
            boost: 10,
          })),
          ...tableList.flatMap((tbl) =>
            tbl.columns.map((col) => ({
              label: col.name,
              type: 'property',
              detail: `${tbl.name}.${col.duckType || col.type}`,
              boost: 5,
            })),
          ),
          ...DUCKDB_EXTRA_COMPLETIONS,
        ];
        return { from: word.from, options: opts, validFor: /^[\w$]*$/ };
      };
      return [
        sqlLang({ dialect: PostgreSQL, schema, upperCaseKeywords: true }),
        PostgreSQL.language.data.of({ autocomplete: duckCompletions }),
      ];
    }

    const pyCompletions = (context: CompletionContext): CompletionResult | null => {
      const before = context.state.sliceDoc(Math.max(0, context.pos - 48), context.pos);
      const quoteMatch = before.match(/note\.(?:sql|asql)\(\s*(['"])([^'"\n]*)$/);
      if (quoteMatch) {
        const from = context.pos - quoteMatch[2].length;
        return {
          from,
          options: tableList.map((tbl) => ({
            label: tbl.name,
            type: 'type',
            detail: `${tbl.columns.length} cols${tbl.rowCount != null ? ` · ${tbl.rowCount.toLocaleString()}r` : ''}`,
            boost: 20,
          })),
          validFor: /^[\w-]*$/,
        };
      }
      const word = context.matchBefore(/[\w.]+/);
      if (!word || (word.from === word.to && !context.explicit)) return null;
      return {
        from: word.from,
        options: [
          { label: 'note.sql', type: 'function', detail: 'Load DuckDB table/SQL as DataFrame', apply: 'note.sql("")', boost: 20 },
          { label: 'note.export', type: 'function', detail: 'Register DataFrame into DuckDB', apply: 'note.export("table_name", df)', boost: 18 },
          { label: 'import pandas as pd', type: 'keyword', detail: 'DataFrames & analysis' },
          { label: 'import numpy as np', type: 'keyword', detail: 'Numerical arrays' },
          { label: 'import matplotlib.pyplot as plt', type: 'keyword', detail: 'Charts & plots' },
        ],
        validFor: /^[\w.]*$/,
      };
    };

    return [
      pythonLang(),
      pythonLang().language.data.of({ autocomplete: pyCompletions }),
    ];
  };

  const buildThemeExtension = (dark: boolean) => [
    syntaxHighlighting(dark ? darkHighlightStyle : lightHighlightStyle),
    EditorView.theme(
      {
        '&': {
          backgroundColor: 'var(--bg-0)',
          color: 'var(--text-100)',
          fontSize: '0.8125rem',
          fontFamily: "var(--app-code-font-family, 'JetBrains Mono', 'Space Mono', monospace)",
          minHeight: `${minHeight}px`,
          maxHeight: `${maxHeight}px`,
        },
        '.cm-scroller': {
          overflow: 'auto',
          lineHeight: '1.55',
          padding: '0.5rem 0',
        },
        '.cm-content': {
          padding: '0 0.75rem',
          caretColor: 'var(--neon-color)',
          minHeight: `${Math.max(48, minHeight - 16)}px`,
        },
        '.cm-line': {
          padding: '0',
        },
        '&.cm-focused': {
          outline: 'none',
          boxShadow: 'inset 2px 0 0 var(--neon-color)',
        },
        '.cm-activeLine': {
          backgroundColor: dark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.03)',
        },
        '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
          backgroundColor: 'color-mix(in oklab, var(--color-primary) 22%, transparent)',
        },
        '.cm-cursor': {
          borderLeftColor: 'var(--neon-color)',
          borderLeftWidth: '1.5px',
        },
        '.cm-placeholder': {
          color: 'var(--text-400)',
          fontStyle: 'italic',
        },
        '.cm-tooltip.cm-tooltip-autocomplete': {
          backgroundColor: 'var(--bg-100)',
          border: '1px solid var(--border-200)',
          borderRadius: '0.5rem',
          boxShadow: 'var(--card-shadow-hover)',
          overflow: 'hidden',
          fontFamily: "var(--app-code-font-family, 'JetBrains Mono', 'Space Mono', monospace)",
          fontSize: '0.75rem',
        },
        '.cm-tooltip-autocomplete ul li': {
          padding: '4px 8px',
          color: 'var(--text-200)',
        },
        '.cm-tooltip-autocomplete ul li[aria-selected]': {
          backgroundColor: 'color-mix(in oklab, var(--color-primary) 14%, transparent)',
          color: 'var(--neon-color)',
        },
        '.cm-completionDetail': {
          color: 'var(--text-400)',
          marginLeft: '0.5rem',
          fontSize: '0.6875rem',
        },
        '.cm-lintRange-error': {
          backgroundImage: 'none',
          textDecoration: 'underline wavy var(--semantic-danger, #ef4444)',
        },
      },
      { dark },
    ),
  ];

  useEffect(() => {
    const parent = hostRef.current;
    if (!parent) return;

    const runKeys = keymap.of([
      {
        key: 'Mod-Enter',
        run: () => {
          onRunRef.current?.();
          return true;
        },
      },
      {
        key: 'Shift-Enter',
        run: () => {
          if (onRunNextRef.current) {
            onRunNextRef.current();
            return true;
          }
          onRunRef.current?.();
          return true;
        },
      },
      {
        key: 'Mod-/',
        run: toggleComment,
      },
      indentWithTab,
    ]);

    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        drawSelection(),
        highlightActiveLine(),
        bracketMatching(),
        autocompletion({ activateOnTyping: true, maxRenderedOptions: 14 }),
        linter(null),
        runKeys,
        keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap]),
        EditorView.contentAttributes.of({
          'aria-label': ariaLabel,
          'aria-multiline': 'true',
          role: 'textbox',
        }),
        placeholder ? cmPlaceholder(placeholder) : [],
        langCompartment.of(buildLanguageExtension(language, tablesRef.current)),
        themeCompartment.of(buildThemeExtension(isDark)),
        readOnlyCompartment.of(EditorState.readOnly.of(readOnly)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;
    const resize = new ResizeObserver(() => { if (parent.clientWidth > 0) view.requestMeasure(); });
    resize.observe(parent);
    return () => {
      resize.disconnect();
      view.destroy();
      viewRef.current = null;
    };
    // Mount once per cell; updates flow through compartments and value sync effect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ariaLabel, language]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompartment.reconfigure(buildLanguageExtension(language, tables)),
    });
  }, [language, tables, langCompartment]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartment.reconfigure(buildThemeExtension(isDark)),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDark, minHeight, maxHeight, themeCompartment]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly, readOnlyCompartment]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const lineNum = extractErrorLine(errorMessage);
    if (!lineNum || lineNum < 1 || lineNum > view.state.doc.lines) {
      view.dispatch(setDiagnostics(view.state, []));
      return;
    }
    const line = view.state.doc.line(lineNum);
    const diag: Diagnostic = {
      from: line.from,
      to: line.to,
      severity: 'error',
      message: errorMessage || 'Execution error',
    };
    view.dispatch(setDiagnostics(view.state, [diag]));
  }, [errorMessage]);

  return (
    <div
      ref={hostRef}
      className="note-codemirror-host w-full overflow-hidden"
      data-language={language}
    />
  );
};
