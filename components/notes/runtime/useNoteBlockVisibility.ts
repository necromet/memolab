import { useEffect, useState } from 'react';

export function useNoteBlockVisibility(enabled: boolean) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!enabled || !element || typeof IntersectionObserver === 'undefined') {
      setVisible(false);
      return;
    }

    let intersects = false;
    const updateVisibility = () => {
      // Inactive tabs keep their layout geometry, so intersection alone is insufficient.
      setVisible(intersects
        && !element.closest('[hidden], [inert], [aria-hidden="true"]')
        && getComputedStyle(element).visibility === 'visible');
    };
    const observer = new IntersectionObserver(([entry]) => {
      intersects = entry.isIntersecting && entry.intersectionRatio > 0;
      updateVisibility();
    });
    const attributes = new MutationObserver(updateVisibility);
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      attributes.observe(parent, { attributes: true, attributeFilter: ['hidden', 'inert', 'aria-hidden'] });
    }
    observer.observe(element);
    return () => {
      observer.disconnect();
      attributes.disconnect();
    };
  }, [element, enabled]);

  return [setElement, enabled && visible] as const;
}
