import React, { useRef, useState, useEffect, type ReactNode } from 'react';

export interface SlidingGroupItem {
  key: string;
  label: ReactNode;
  icon?: ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

interface SlidingGroupProps {
  items: SlidingGroupItem[];
  activeKey: string;
  onSelect?: (key: string) => void;
  direction?: 'vertical' | 'horizontal';
  className?: string;
  style?: React.CSSProperties;
  indicatorClassName?: string;
  indicatorStyle?: React.CSSProperties;
  renderItem?: (item: SlidingGroupItem, isActive: boolean) => ReactNode;
}

export const SlidingGroup: React.FC<SlidingGroupProps> = ({
  items,
  activeKey,
  onSelect,
  direction = 'vertical',
  className,
  style,
  indicatorClassName,
  indicatorStyle,
  renderItem,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Map<number, HTMLElement>>(new Map());
  const [indicator, setIndicator] = useState({ offset: 0, size: 0 });

  const activeIndex = items.findIndex((i) => i.key === activeKey);
  const isVertical = direction === 'vertical';

  useEffect(() => {
    const updateIndicator = () => {
      const btn = buttonRefs.current.get(activeIndex);
      const container = containerRef.current;
      if (!btn || !container) return;

      const containerRect = container.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();

      if (isVertical) {
        setIndicator({
          offset: btnRect.top - containerRect.top,
          size: btnRect.height,
        });
      } else {
        setIndicator({
          offset: btnRect.left - containerRect.left,
          size: btnRect.width,
        });
      }
    };

    updateIndicator();
    window.addEventListener('resize', updateIndicator);
    const observer = new ResizeObserver(updateIndicator);
    if (containerRef.current) observer.observe(containerRef.current);

    return () => {
      window.removeEventListener('resize', updateIndicator);
      observer.disconnect();
    };
  }, [activeIndex, isVertical, items]);

  const defaultIndicatorStyle: React.CSSProperties = isVertical
    ? {
        top: 0,
        left: 4,
        right: 4,
        height: indicator.size,
        transform: `translate3d(0, ${indicator.offset}px, 0)`,
      }
    : {
        left: 0,
        top: 4,
        bottom: 4,
        width: indicator.size,
        transform: `translate3d(${indicator.offset}px, 0, 0)`,
      };

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  return (
    <div
      ref={containerRef}
      className={`relative ${isVertical ? 'flex flex-col' : 'flex'} ${className ?? ''}`}
      style={style}
    >
      <div
        className={`absolute rounded-xl pointer-events-none ${indicatorClassName ?? ''}`}
        style={{
          ...defaultIndicatorStyle,
          backgroundColor: 'var(--color-base-100)',
          boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
          transition: prefersReducedMotion
            ? 'none'
            : 'transform 220ms var(--ease-out, cubic-bezier(0.23, 1, 0.32, 1)), height 200ms var(--ease-out, cubic-bezier(0.23, 1, 0.32, 1)), width 200ms var(--ease-out, cubic-bezier(0.23, 1, 0.32, 1))',
          willChange: 'transform',
          zIndex: 0,
          ...indicatorStyle,
        }}
      />
      {items.map((item, index) => {
        const isActive = activeKey === item.key;
        return (
          <div key={item.key} className={`relative z-[1] ${isVertical ? 'w-full' : 'flex-1 min-w-0 flex'}`}>
            {renderItem ? (
              <div
                ref={(el) => {
                  if (el) buttonRefs.current.set(index, el);
                }}
                onClick={onSelect ? () => onSelect(item.key) : undefined}
                className="w-full flex"
              >
                {renderItem(item, isActive)}
              </div>
            ) : (
              <button
                ref={(el) => {
                  if (el) buttonRefs.current.set(index, el);
                }}
                onClick={() => onSelect?.(item.key)}
                className={`w-full ${item.className ?? ''}`}
                style={item.style}
              >
                {item.icon}
                {item.label}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
};
