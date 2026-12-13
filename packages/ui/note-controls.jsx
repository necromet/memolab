import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import * as Select from '@radix-ui/react-select';
import { Check, Copy, AlertCircle, X, ChevronDown, ChevronUp } from 'lucide-react';
import { Tooltip } from './tooltip.jsx';

const NestedSelect = createContext(null);

export function NotePopover({ trigger, label, children, align = 'end', className = '' }) {
  const activeSelect = useRef(null);
  const triggerRef = useRef(null);
  const closedByKeyboard = useRef(false);
  return <NestedSelect.Provider value={activeSelect}><Popover.Root onOpenChange={open => { if (open) closedByKeyboard.current = false; }}>
    <Popover.Trigger asChild ref={triggerRef}>{trigger}</Popover.Trigger>
    <Popover.Portal>
      <Popover.Content aria-label={label} align={align} sideOffset={8} collisionPadding={12} className={`note-popover ${className}`}
        onEscapeKeyDown={event => {
          // Radix versions can have separate dismissal stacks. Close the nested selector first.
          if (activeSelect.current) { event.preventDefault(); activeSelect.current(); }
          else closedByKeyboard.current = true;
        }} onInteractOutside={event => {
          if ((event.target instanceof Element && event.target.closest('.note-select-content')) ||
            (activeSelect.current && event.detail.originalEvent.type === 'focusin')) event.preventDefault();
        }} onCloseAutoFocus={event => {
          if (closedByKeyboard.current) { event.preventDefault(); triggerRef.current?.focus(); }
        }}>
        <div className="note-popover-heading"><strong>{label}</strong><Popover.Close aria-label={`Close ${label}`} className="note-control"><X size={15} /></Popover.Close></div>
        {children}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root></NestedSelect.Provider>;
}

export function NoteSelect({ label, value, onValueChange, options, id, className = '' }) {
  const [open, setOpen] = useState(false);
  const activeSelect = useContext(NestedSelect);
  const triggerRef = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (open && activeSelect) activeSelect.current = close;
  }, [open, activeSelect, close]);
  useEffect(() => () => { if (activeSelect?.current === close) activeSelect.current = null; }, [activeSelect, close]);
  const selected = options.find(option => option.value === value);
  return <Select.Root value={value} onValueChange={onValueChange} open={open} onOpenChange={setOpen}>
    <Select.Trigger ref={triggerRef} id={id} aria-label={label} className={`note-select-trigger ${className}`}>
      <Select.Value><span className="note-select-value">{selected?.icon}<span>{selected?.label}</span></span></Select.Value><Select.Icon><ChevronDown size={14} /></Select.Icon>
    </Select.Trigger>
    <Select.Portal>
      <Select.Content position="popper" sideOffset={6} collisionPadding={12} className="note-select-content" onCloseAutoFocus={event => {
        event.preventDefault();
        triggerRef.current?.focus();
        if (activeSelect?.current === close) activeSelect.current = null;
      }}>
        <Select.ScrollUpButton className="note-select-scroll"><ChevronUp size={14} /></Select.ScrollUpButton>
        <Select.Viewport className="note-select-viewport">
          {options.map(option => <Select.Item key={option.value} value={option.value} className="note-select-item">
            <span className="note-select-option">{option.icon}<Select.ItemText>{option.label}</Select.ItemText></span><Select.ItemIndicator><Check size={14} /></Select.ItemIndicator>
          </Select.Item>)}
        </Select.Viewport>
        <Select.ScrollDownButton className="note-select-scroll"><ChevronDown size={14} /></Select.ScrollDownButton>
      </Select.Content>
    </Select.Portal>
  </Select.Root>;
}

export function NoteCopyButton({ text, label = 'Copy code', className = '' }) {
  const [status, setStatus] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch { setStatus('error'); }
    timer.current = setTimeout(() => setStatus(''), 2500);
  }
  return <span className="note-copy-action">
    <Tooltip content={status === 'copied' ? 'Copied' : label}>
      <button type="button" onClick={copy} aria-label={label} className={`note-control ${className}`} data-copy-state={status}>
        {status === 'copied' ? <Check size={14} /> : status === 'error' ? <AlertCircle size={14} /> : <Copy size={14} />}
      </button>
    </Tooltip>
    <span className="note-copy-feedback" role="status">{status === 'error' ? 'Copy failed' : status === 'copied' ? 'Copied' : ''}</span>
  </span>;
}
