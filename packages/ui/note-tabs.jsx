import React, { useLayoutEffect, useRef, useState } from 'react';

export const NOTE_TAB_REVEAL = 'note-tab-reveal';
export const NOTE_TOGGLE_REVEAL = 'note-toggle-reveal';

export function noteTabDomIds(prefix, id) {
  return { tab: `${prefix}-tab-${id}`, panel: `${prefix}-panel-${id}` };
}

export function revealNoteTarget(target, visit) {
  let needsFrame = false;
  for (let parent = target.parentElement; parent; parent = parent.parentElement) {
    if (parent.matches('[data-note-tab-panel][hidden]')) {
      parent.dispatchEvent(new CustomEvent(NOTE_TAB_REVEAL, { bubbles: true, detail: parent.dataset.blockId }));
      needsFrame = true;
    }
    if (parent.matches('[data-type="toggle"][data-expanded="false"]')) {
      parent.dispatchEvent(new CustomEvent(NOTE_TOGGLE_REVEAL));
      needsFrame = true;
    }
    if (parent.tagName === 'DETAILS') parent.open = true;
  }
  if (needsFrame) requestAnimationFrame(() => { if (target.isConnected) visit(target); });
  else visit(target);
}

export function NoteTabBar({ tabs, activeId, prefix, onActivate, onEnterPanel, actions }) {
  const list = useRef(null);
  const [focused, setFocused] = useState(null);
  const [overflow, setOverflow] = useState({ start: false, end: false });
  const rovingId = tabs.some(tab => tab.id === focused) ? focused : activeId;

  useLayoutEffect(() => {
    const strip = list.current;
    const updateOverflow = () => {
      const offset = Math.abs(strip.scrollLeft);
      const start = offset > 1;
      const end = strip.scrollWidth - strip.clientWidth - offset > 1;
      setOverflow(previous => previous.start === start && previous.end === end ? previous : { start, end });
    };
    const measure = () => {
      const active = strip.querySelector('[aria-selected="true"]');
      if (active) {
        strip.style.setProperty('--note-tab-indicator-x', `${active.offsetLeft}px`);
        strip.style.setProperty('--note-tab-indicator-scale', active.offsetWidth);
        strip.dataset.indicator = '';
      }
      updateOverflow();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    for (const child of strip.children) observer.observe(child);
    strip.addEventListener('scroll', updateOverflow, { passive: true });
    return () => { observer.disconnect(); strip.removeEventListener('scroll', updateOverflow); };
  }, [tabs, activeId]);

  function keepVisible(button) {
    const strip = list.current;
    const viewport = strip.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    if (rect.right > viewport.right) strip.scrollLeft += rect.right - viewport.right;
    if (rect.left < viewport.left) strip.scrollLeft += rect.left - viewport.left;
  }

  useLayoutEffect(() => {
    const strip = list.current;
    if (!strip.contains(document.activeElement)) {
      const button = Array.from(strip.children).find(child => child.getAttribute('aria-selected') === 'true');
      if (button) keepVisible(button);
    }
  }, [activeId]);

  function onKeyDown(event, index) {
    const { key } = event;
    if (key === 'Tab' && !event.shiftKey && onEnterPanel) {
      event.preventDefault();
      onEnterPanel(activeId);
      return;
    }
    const direction = getComputedStyle(list.current).direction === 'rtl' ? -1 : 1;
    const endpoints = { Home: 0, End: tabs.length - 1 };
    const delta = key === 'ArrowLeft' ? -direction : key === 'ArrowRight' ? direction : 0;
    if (!delta && !Object.hasOwn(endpoints, key)) return;
    event.preventDefault();
    const next = endpoints[key] ?? (index + tabs.length + delta) % tabs.length;
    list.current.children[next]?.focus();
  }

  return <div className="note-tabs-bar">
    {actions && <div className="note-tabs-actions">{actions}</div>}
    <div className="note-tabs-viewport" data-overflow-start={overflow.start || undefined} data-overflow-end={overflow.end || undefined}>
      <div ref={list} className="note-tabs-list" role="tablist" aria-label="Content tabs"
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null); }}>
        {tabs.map(({ id, title }, index) => {
          const ids = noteTabDomIds(prefix, id);
          return <button key={id} type="button" role="tab" id={ids.tab} aria-controls={ids.panel}
            aria-selected={id === activeId} tabIndex={id === rovingId ? 0 : -1} title={title}
            onKeyDown={event => onKeyDown(event, index)} onClick={() => onActivate(id)}
            onFocus={event => { setFocused(id); keepVisible(event.currentTarget); }}>
            <span>{title}</span>
          </button>;
        })}
      </div>
    </div>
  </div>;
}
