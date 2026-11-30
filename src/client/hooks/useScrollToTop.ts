import { useEffect, useRef } from 'react';

/** Brings an alert or the result banner back into view. */
export const scrollToTop = (): void => {
  const reduced = window.matchMedia?.(
    '(prefers-reduced-motion: reduce)'
  ).matches;
  window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
};

/** Scrolls back to the result banner once a game finishes. */
export const useScrollToTop = (active: boolean): void => {
  const wasActive = useRef(active);

  useEffect(() => {
    if (active && !wasActive.current) scrollToTop();
    wasActive.current = active;
  }, [active]);
};
