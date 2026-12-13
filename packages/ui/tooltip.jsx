import React, { cloneElement, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const VIEWPORT_PADDING = 8;
const EXIT_ANIMATION_MS = 100;
const SKIP_DELAY_WINDOW_MS = 300;
let lastTooltipClosedAt = 0;

function assignRef(ref, value) {
  if (typeof ref === 'function') {
    ref(value);
  } else if (ref && typeof ref === 'object') {
    ref.current = value;
  }
}

function computeTooltipPosition(triggerRect, tooltipRect, side, align, sideOffset) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let resolvedSide = side;
  if (side === 'top' && triggerRect.top - sideOffset - tooltipRect.height < VIEWPORT_PADDING) {
    if (triggerRect.bottom + sideOffset + tooltipRect.height <= vh - VIEWPORT_PADDING) {
      resolvedSide = 'bottom';
    }
  } else if (side === 'bottom' && triggerRect.bottom + sideOffset + tooltipRect.height > vh - VIEWPORT_PADDING) {
    if (triggerRect.top - sideOffset - tooltipRect.height >= VIEWPORT_PADDING) {
      resolvedSide = 'top';
    }
  } else if (side === 'left' && triggerRect.left - sideOffset - tooltipRect.width < VIEWPORT_PADDING) {
    if (triggerRect.right + sideOffset + tooltipRect.width <= vw - VIEWPORT_PADDING) {
      resolvedSide = 'right';
    }
  } else if (side === 'right' && triggerRect.right + sideOffset + tooltipRect.width > vw - VIEWPORT_PADDING) {
    if (triggerRect.left - sideOffset - tooltipRect.width >= VIEWPORT_PADDING) {
      resolvedSide = 'left';
    }
  }

  let top = 0;
  let left = 0;

  if (resolvedSide === 'top' || resolvedSide === 'bottom') {
    top = resolvedSide === 'top'
      ? triggerRect.top - sideOffset - tooltipRect.height
      : triggerRect.bottom + sideOffset;

    if (align === 'start') {
      left = triggerRect.left;
    } else if (align === 'end') {
      left = triggerRect.right - tooltipRect.width;
    } else {
      left = triggerRect.left + (triggerRect.width - tooltipRect.width) / 2;
    }
  } else {
    left = resolvedSide === 'left'
      ? triggerRect.left - sideOffset - tooltipRect.width
      : triggerRect.right + sideOffset;

    if (align === 'start') {
      top = triggerRect.top;
    } else if (align === 'end') {
      top = triggerRect.bottom - tooltipRect.height;
    } else {
      top = triggerRect.top + (triggerRect.height - tooltipRect.height) / 2;
    }
  }

  left = Math.max(VIEWPORT_PADDING, Math.min(left, vw - tooltipRect.width - VIEWPORT_PADDING));
  top = Math.max(VIEWPORT_PADDING, Math.min(top, vh - tooltipRect.height - VIEWPORT_PADDING));

  return { top, left, resolvedSide };
}

export function Tooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  sideOffset = 8,
  delayDuration = 220,
  disabled = false,
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [instant, setInstant] = useState(false);
  const [coords, setCoords] = useState({ top: -9999, left: -9999, resolvedSide: side });
  const triggerRef = useRef(null);
  const tooltipRef = useRef(null);
  const openTimerRef = useRef(null);
  const closeTimerRef = useRef(null);
  const tooltipId = useId();

  const hasContent = content !== null && content !== undefined && content !== '';
  const isEnabled = hasContent && !disabled;

  const clearTimers = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const show = useCallback((delay = delayDuration) => {
    if (!isEnabled) return;
    clearTimers();
    const withinSkipWindow = Date.now() - lastTooltipClosedAt <= SKIP_DELAY_WINDOW_MS;
    if (delay <= 0 || withinSkipWindow) {
      setInstant(withinSkipWindow);
      setMounted(true);
      setOpen(true);
      return;
    }
    setInstant(false);
    openTimerRef.current = setTimeout(() => {
      setMounted(true);
      setOpen(true);
    }, delay);
  }, [clearTimers, delayDuration, isEnabled]);

  const hide = useCallback(() => {
    clearTimers();
    if (open) {
      lastTooltipClosedAt = Date.now();
    }
    setOpen(false);
    closeTimerRef.current = setTimeout(() => {
      setMounted(false);
      setInstant(false);
    }, EXIT_ANIMATION_MS);
  }, [clearTimers, open]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  useEffect(() => {
    if (!isEnabled && (open || mounted)) {
      clearTimers();
      setOpen(false);
      setMounted(false);
    }
  }, [clearTimers, isEnabled, mounted, open]);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current || !tooltipRef.current) return;
    const triggerRect = triggerRef.current.getBoundingClientRect();
    const tooltipRect = tooltipRef.current.getBoundingClientRect();
    setCoords(computeTooltipPosition(triggerRect, tooltipRect, side, align, sideOffset));
  }, [align, side, sideOffset]);

  useLayoutEffect(() => {
    if (mounted && open) {
      updatePosition();
    }
  }, [mounted, open, content, updatePosition]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') hide();
    };
    const handleReposition = () => updatePosition();
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [hide, open, updatePosition]);

  if (!isEnabled) {
    return children;
  }

  let trigger = children;
  if (isValidElement(children)) {
    const childProps = children.props;
    const childRef = children.props.ref;
    trigger = cloneElement(children, {
      ref: (node) => {
        triggerRef.current = node;
        assignRef(childRef, node);
      },
      'aria-describedby': open ? tooltipId : childProps['aria-describedby'],
      onMouseEnter: (event) => {
        childProps.onMouseEnter?.(event);
        show(delayDuration);
      },
      onMouseLeave: (event) => {
        childProps.onMouseLeave?.(event);
        hide();
      },
      onPointerDown: (event) => {
        childProps.onPointerDown?.(event);
        hide();
      },
      onFocus: (event) => {
        childProps.onFocus?.(event);
        if (event.target?.matches?.(':focus-visible')) {
          show(60);
        }
      },
      onBlur: (event) => {
        childProps.onBlur?.(event);
        hide();
      },
    });
  } else {
    trigger = (
      <span
        ref={triggerRef}
        className="memolab-tooltip-trigger"
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={() => show(delayDuration)}
        onMouseLeave={hide}
        onPointerDown={hide}
        onFocus={(event) => {
          if (event.target?.matches?.(':focus-visible')) show(60);
        }}
        onBlur={hide}
      >
        {children}
      </span>
    );
  }

  return (
    <>
      {trigger}
      {mounted && typeof document !== 'undefined' && createPortal(
        <div
          ref={tooltipRef}
          id={tooltipId}
          role="tooltip"
          className={`memolab-tooltip ${className}`.trim()}
          data-state={open ? 'open' : 'closed'}
          data-instant={instant ? 'true' : undefined}
          data-side={coords.resolvedSide}
          style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
        >
          {content}
        </div>,
        document.body
      )}
    </>
  );
}
