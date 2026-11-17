import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Eyebrow } from './components/ui';

export const Splash = () => (
  <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-white px-6 py-12 text-center dark:bg-neutral-950">
    <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-brand/10 to-transparent" />
    <div className="relative flex max-w-sm flex-col items-center gap-4">
      <div className="flex size-11 items-center justify-center rounded-xl bg-brand text-xl font-black text-white shadow-brand">
        R
      </div>
      <Eyebrow className="tracking-[0.3em]">Reddword</Eyebrow>
      <h1 className="text-3xl font-black leading-tight tracking-tight text-neutral-900 dark:text-white">
        The daily <span className="text-brand">crossword race</span>
      </h1>
      <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
        Pick easy, medium, or hard and race the clock. Each tier has its own
        leaderboard.
      </p>
      <Button
        className="mt-2 px-7 py-3"
        onClick={(event) => requestExpandedMode(event.nativeEvent, 'game')}
      >
        Play today&apos;s crossword <span aria-hidden="true">→</span>
      </Button>
    </div>
  </div>
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
