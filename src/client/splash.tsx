import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Eyebrow } from './components/ui';

export const Splash = () => (
  <div className="relative flex h-full w-full touch-pan-y items-center gap-3 overflow-hidden bg-white px-4 py-3 text-left dark:bg-neutral-950 sm:gap-4 sm:px-5">
    <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-brand/10 to-transparent" />
    <div className="relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand text-lg font-black text-white shadow-brand">
      R
    </div>
    <div className="relative min-w-0 flex-1">
      <Eyebrow className="tracking-[0.2em]">Reddword</Eyebrow>
      <h1 className="truncate text-base font-black leading-tight tracking-tight text-neutral-900 dark:text-white">
        The crossword race
      </h1>
      <p className="truncate text-xs text-neutral-500 dark:text-neutral-400">
        Easy, medium, or hard — race the clock.
      </p>
    </div>
    <Button
      className="relative shrink-0 px-4 py-2 text-xs"
      onClick={(event) => requestExpandedMode(event.nativeEvent, 'game')}
    >
      Play <span aria-hidden="true">→</span>
    </Button>
  </div>
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
