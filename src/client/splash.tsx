import './index.css';

import { context, requestExpandedMode } from '@devvit/web/client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { postDifficulty } from '../shared/difficulty';
import { SplashBanner } from './components/SplashBanner';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SplashBanner
      difficulty={postDifficulty(context?.postData)}
      onPlay={(event) => requestExpandedMode(event.nativeEvent, 'game')}
    />
  </StrictMode>
);
