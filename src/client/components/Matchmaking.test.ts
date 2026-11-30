import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  GameModeSwitch,
  MatchEndedPanel,
  MatchmakingPanel,
} from './Matchmaking';

const noop = () => {};

const renderMode = (
  mode: Parameters<typeof GameModeSwitch>[0]['mode'],
  overrides: Partial<Parameters<typeof GameModeSwitch>[0]> = {}
) =>
  renderToString(
    h(GameModeSwitch, {
      mode,
      onSelect: noop,
      ...overrides,
    })
  );

const renderWaiting = (
  overrides: Partial<Parameters<typeof MatchmakingPanel>[0]> = {}
) =>
  renderToString(
    h(MatchmakingPanel, {
      difficulty: 'easy',
      joinedAt: 1000,
      now: 6000,
      onCancel: noop,
      onBackToAi: noop,
      ...overrides,
    })
  );

const renderEnded = (
  status: Parameters<typeof MatchEndedPanel>[0]['status'],
  overrides: Partial<Parameters<typeof MatchEndedPanel>[0]> = {}
) =>
  renderToString(
    h(MatchEndedPanel, {
      status,
      opponentName: 'crossword_fan',
      onFindAgain: noop,
      onBackToAi: noop,
      ...overrides,
    })
  );

describe('GameModeSwitch', () => {
  it('exposes an accessible group with the AI mode pressed', () => {
    const markup = renderMode('ai');
    expect(markup).toContain('role="group"');
    expect(markup).toContain('aria-label="Game mode"');
    expect(markup).toMatch(
      /<button[^>]*aria-pressed="true"[^>]*>VS AI<\/button>/
    );
    expect(markup).toMatch(
      /<button[^>]*aria-pressed="false"[^>]*>VS HUMAN<\/button>/
    );
  });

  it('presses the human toggle while playing or waiting', () => {
    const modes: ('human' | 'waiting')[] = ['human', 'waiting'];
    for (const mode of modes) {
      const markup = renderMode(mode);
      expect(markup).toMatch(
        /<button[^>]*aria-pressed="false"[^>]*>VS AI<\/button>/
      );
      expect(markup).toMatch(
        /<button[^>]*aria-pressed="true"[^>]*>VS HUMAN<\/button>/
      );
    }
  });

  it('disables both toggles while switching', () => {
    const markup = renderMode('human', {
      disabled: true,
      switching: true,
    });
    expect(markup).toContain('aria-busy="true"');
    expect(markup.match(/<button[^>]*disabled=""/g)).toHaveLength(2);
  });
});

describe('MatchmakingPanel', () => {
  it('shows the difficulty, live wait time, and waiting actions', () => {
    const markup = renderWaiting({
      difficulty: 'medium',
      joinedAt: 1000,
      now: 61000,
    });
    expect(markup).toContain('Finding a human opponent');
    expect(markup).toContain(
      'Another player on this post at Medium difficulty ' +
        'will pair with you automatically.'
    );
    expect(markup).toContain('role="status"');
    expect(markup).toContain('aria-live="polite"');
    expect(markup).toContain('Waiting for 1:00');
    expect(markup).toContain('>Cancel</button>');
    expect(markup).toContain('>Back to AI game</button>');
  });

  it('disables waiting actions while cancellation is pending', () => {
    const markup = renderWaiting({ cancelling: true });
    expect(markup).toContain('Cancelling…');
    expect(markup).toContain('aria-busy="true"');
    expect(markup.match(/<button[^>]*disabled=""/g)).toHaveLength(2);
  });
});

describe('MatchEndedPanel', () => {
  const cases: {
    status: 'abandoned' | 'completed';
    heading: string;
    description: string;
  }[] = [
    {
      status: 'abandoned',
      heading: 'Your opponent left the match',
      description: 'crossword_fan is no longer in this match.',
    },
    {
      status: 'completed',
      heading: 'Match complete',
      description: 'Your match with crossword_fan is complete.',
    },
  ];

  it.each(cases)('renders the $status state', (testCase) => {
    const markup = renderEnded(testCase.status);
    expect(markup).toContain(testCase.heading);
    expect(markup).toContain(testCase.description);
    expect(markup).toContain('>Find another opponent</button>');
    expect(markup).toContain('>Back to AI game</button>');
  });

  it('disables both actions when requested', () => {
    const markup = renderEnded('completed', { disabled: true });
    expect(markup.match(/<button[^>]*disabled=""/g)).toHaveLength(2);
  });
});
