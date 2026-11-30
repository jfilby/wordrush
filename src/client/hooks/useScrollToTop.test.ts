// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useScrollToTop } from './useScrollToTop';

const Probe = ({ active }: { active: boolean }) => {
  useScrollToTop(active);
  return null;
};

describe('useScrollToTop', () => {
  let root: Root;
  let scrollTo: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const render = (active: boolean) =>
    act(() => root.render(createElement(Probe, { active })));

  it('scrolls to the top once when a game ends', () => {
    render(false);
    render(true);
    render(true);

    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('does not scroll for a game that is already over on load', () => {
    render(true);
    render(true);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('scrolls again after a restart and a second finish', () => {
    render(true);
    render(false);
    render(true);

    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('scrolls instantly when motion is reduced', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener: vi.fn() }))
    );
    render(false);
    render(true);

    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });
});
