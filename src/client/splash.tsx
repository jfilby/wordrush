import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

export const Splash = () => (
  <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-white p-6 text-center dark:bg-neutral-950">
    <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-[#d93900]">
      Reddword
    </p>
    <h1 className="text-3xl font-black leading-tight text-neutral-900 dark:text-white">
      The daily crossword race
    </h1>
    <p className="max-w-xs text-sm text-neutral-600 dark:text-neutral-300">
      Solve the grid against the clock. The fastest solvers climb the
      leaderboard.
    </p>
    <button
      type="button"
      onClick={(event) => requestExpandedMode(event.nativeEvent, 'game')}
      className="mt-2 rounded-full bg-[#d93900] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#b32e00]"
    >
      Play today&apos;s crossword
    </button>
  </div>
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
