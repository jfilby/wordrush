import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrandMark, Button, Eyebrow } from './components/ui';

export const Splash = () => (
  <div
    className={
      'relative flex h-full w-full touch-pan-y items-center gap-3 ' +
      'overflow-hidden bg-ink px-4 py-3 text-left text-white ' +
      'sm:gap-4 sm:px-5'
    }
  >
    <div
      aria-hidden="true"
      className={
        'pointer-events-none absolute -right-10 -top-16 size-48 ' +
        'rounded-full bg-brand/20 blur-3xl'
      }
    />
    <BrandMark className="relative ring-1 ring-white/15" />
    <div className="relative min-w-0 flex-1">
      <Eyebrow onDark>WordRush</Eyebrow>
      <h1
        className={'truncate text-base font-black leading-tight tracking-tight'}
      >
        The crossword race
      </h1>
      <p className="truncate text-xs text-white/55">
        Race the clock. Challenge AI or a human.
      </p>
    </div>
    <Button
      className="relative shrink-0 px-4 text-xs"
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
