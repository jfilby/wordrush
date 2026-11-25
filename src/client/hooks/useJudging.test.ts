// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { EndTurnResponse } from '../../shared/api';
import {
  buildJudgingFrames,
  useJudging,
  type JudgingFrame,
  type JudgingInput,
} from './useJudging';

const wordCells = [
  { row: 0, col: 0 },
  { row: 0, col: 1 },
  { row: 0, col: 2 },
];
const aiWordCells = [
  { row: 1, col: 0 },
  { row: 2, col: 0 },
];

const response: EndTurnResponse = {
  type: 'turn',
  letters: ['CAT', 'ARE', 'TEA'],
  rack: [{ id: 'r1', letter: 'S' }],
  pileCount: 2,
  turn: 2,
  score: 3,
  delta: 3,
  returned: 1,
  opponent: {
    username: 'WordRush AI',
    score: 4,
    turn: 2,
    lastMove: { placed: 1, completed: 1, delta: 4 },
  },
  judgement: {
    correct: [{ row: 0, col: 0 }],
    wrong: [{ pos: { row: 0, col: 1 }, id: 'w1', letter: 'X' }],
    words: [{ key: 'across-1', cells: wordCells, points: 3 }],
  },
  opponentJudgement: {
    correct: [{ row: 1, col: 2 }],
    wrong: [],
    words: [{ key: 'down-1', cells: aiWordCells, points: 3 }],
  },
};

const before: JudgingInput['before'] = {
  letters: ['...', '...', '...'],
  rack: [],
  score: 0,
  opponentScore: 0,
};

describe('buildJudgingFrames', () => {
  it('glows wrong letters red before reclaiming them', () => {
    const withPlace = {
      ...before,
      letters: ['.X.', '...', '...'],
    };
    const frames = buildJudgingFrames({ response, before: withPlace });

    expect(frames).toHaveLength(7);
    expect(frames[0]?.side).toBe('player');
    expect(frames[0]?.letters[0]?.[1]).toBe('X');
    expect(frames[0]?.wrong.has('0:1')).toBe(true);
    expect(frames[0]?.flying).toEqual([]);
    expect(frames[1]?.wrong.size).toBe(0);
    expect(frames[1]?.flying).toEqual([
      {
        id: 'w1',
        letter: 'X',
        from: { row: 0, col: 1 },
        order: 0,
        toRack: true,
      },
    ]);
    expect(frames[1]?.score).toBe(-1);
  });

  it('replays correct cells and words after the wrong letters', () => {
    const frames = buildJudgingFrames({ response, before });

    expect(frames[2]?.side).toBe('player');
    expect(frames[2]?.score).toBe(0);
    expect(frames[2]?.correct.has('0:0')).toBe(true);
    expect(frames[3]?.word?.has('0:2')).toBe(true);
    expect(frames[3]?.score).toBe(3);
    expect(frames[4]?.dealing).toEqual([
      {
        id: 'ai-1:2',
        letter: 'E',
        to: { row: 1, col: 2 },
        order: 0,
      },
    ]);
    expect(frames[4]?.letters[1]?.[2]).toBe('.');
    expect(frames[4]?.side).toBe('opponent');
    expect(frames[6]?.side).toBe('opponent');
    expect(frames[4]?.opponentScore).toBe(0);
    expect(frames[5]?.letters).toEqual(response.letters);
    expect(frames[5]?.opponentScore).toBe(1);
    expect(frames[6]?.word?.has('1:0')).toBe(true);
    expect(frames[6]?.opponentScore).toBe(4);
  });

  it('sends opponent letters off the board instead of to the rack', () => {
    const aiOnly: EndTurnResponse = {
      ...response,
      judgement: { correct: [], wrong: [], words: [] },
      opponentJudgement: {
        correct: [],
        wrong: [{ pos: { row: 2, col: 0 }, id: 'aw1', letter: 'Q' }],
        words: [],
      },
      opponent: { ...response.opponent, score: 1 },
    };

    const frames = buildJudgingFrames({ response: aiOnly, before });
    expect(frames).toHaveLength(2);
    expect(frames[0]?.wrong.has('2:0')).toBe(true);
    expect(frames[0]?.letters[2]?.[0]).toBe('Q');
    expect(frames[0]?.side).toBe('opponent');
    expect(frames[1]?.flying[0]?.toRack).toBe(false);
    expect(frames[1]?.opponentScore).toBe(-1);
  });

  it('stays idle when the response has no judging detail', () => {
    const mockish: Omit<EndTurnResponse, 'judgement' | 'opponentJudgement'> = {
      type: response.type,
      letters: response.letters,
      rack: response.rack,
      pileCount: response.pileCount,
      turn: response.turn,
      score: response.score,
      delta: response.delta,
      returned: response.returned,
      opponent: response.opponent,
    };
    expect(buildJudgingFrames({ response: mockish, before })).toEqual([]);
  });
});

describe('useJudging', () => {
  it('advances one frame at a time and then goes idle', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.useFakeTimers();
    const seen: (JudgingFrame | null)[] = [];
    const input: JudgingInput = { response, before };
    const Probe = () => {
      const frame = useJudging(input);
      useEffect(() => {
        seen.push(frame);
      }, [frame]);
      return null;
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(createElement(Probe));
      });
      expect(seen[0]?.wrong.has('0:1')).toBe(true);
      expect(seen[0]?.flying).toHaveLength(0);
      await act(async () => {
        vi.advanceTimersByTime(600);
      });
      expect(seen.at(-1)?.flying).toHaveLength(1);
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      expect(seen.at(-1)?.word).toBeNull();
      expect(seen.at(-1)?.correct.has('0:0')).toBe(true);
      await act(async () => {
        vi.advanceTimersByTime(650);
      });
      expect(seen.at(-1)?.word?.has('0:2')).toBe(true);
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(seen.at(-1)?.dealing).toHaveLength(1);
      expect(seen.at(-1)?.letters[1]?.[2]).toBe('.');
      await act(async () => {
        vi.advanceTimersByTime(900);
      });
      expect(seen.at(-1)?.opponentScore).toBe(1);
      await act(async () => {
        vi.advanceTimersByTime(650);
      });
      expect(seen.at(-1)?.opponentScore).toBe(4);
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(seen.at(-1)).toBeNull();
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      vi.useRealTimers();
    }
  });
});
