import { useEffect, useRef } from 'react';

/** Scrolls back to the result banner once a game finishes. */
export const useScrollToTop = (active: boolean): void => {
  const wasActive = useRef(active);

  useEffect(() => {
    if (active && !wasActive.current) {
      const reduced = window.matchMedia?.(
        '(prefers-reduced-motion: reduce)'
      ).matches;
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    }
    wasActive.current = active;
  }, [active]);
};
