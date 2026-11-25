import { useEffect, useMemo, useState } from 'react';
import {
  emptyJudgement,
  type EndTurnResponse,
  type Judgement,
  type RackTile,
} from '../../shared/api';
import type { CellPos } from '../../shared/crossword';
import { EMPTY, cellKey } from '../../shared/crossword';

const WRONG_GLOW_MS = 600;
const WRONG_MS = 700;
const DEAL_MS = 900;
const CORRECT_MS = 650;
const WORD_MS = 500;

/** Board and totals as they looked just before the judged turn. */
export type JudgementStart = {
  letters: readonly string[];
  rack: readonly RackTile[];
  score: number;
  opponentScore: number;
};

/** A turn response reduced to what the display timeline actually needs. */
export type JudgingResult = Pick<
  EndTurnResponse,
  'letters' | 'rack' | 'score' | 'opponent'
> & {
  judgement?: Judgement;
  opponentJudgement?: Judgement;
};

export type JudgingInput = {
  response: JudgingResult;
  before: JudgementStart;
};

/** A reclaimed letter moving back to the rack or off the AI's side. */
export type FlyingLetter = {
  id: string;
  letter: string;
  from: CellPos;
  order: number;
  toRack: boolean;
};

/** An AI letter falling from above the grid into its cell. */
export type DealtLetter = {
  id: string;
  letter: string;
  to: CellPos;
  order: number;
};

export type JudgingSide = 'player' | 'opponent';

/** One beat of the judging animation, already resolved to display values. */
export type JudgingFrame = {
  durationMs: number;
  side: JudgingSide;
  letters: string[];
  rack: RackTile[];
  score: number;
  opponentScore: number;
  correct: ReadonlySet<string>;
  /** Cell keys glowing red before wrong letters are reclaimed. */
  wrong: ReadonlySet<string>;
  word: ReadonlySet<string> | null;
  flying: readonly FlyingLetter[];
  dealing: readonly DealtLetter[];
};

const keys = (cells: readonly CellPos[]): Set<string> =>
  new Set(cells.map(cellKey));

const clearCells = (
  letters: readonly string[],
  cells: readonly CellPos[]
): string[] => {
  const rows = [...letters];
  for (const cell of cells) {
    const line = rows[cell.row];
    if (line === undefined) continue;
    rows[cell.row] = line.slice(0, cell.col) + EMPTY + line.slice(cell.col + 1);
  }
  return rows;
};

/** Puts reclaimed letters back on the grid for the red glow beat. */
const withWrongLetters = (
  letters: readonly string[],
  wrong: Judgement['wrong']
): string[] => {
  const rows = [...letters];
  for (const item of wrong) {
    const line = rows[item.pos.row];
    if (line === undefined) continue;
    rows[item.pos.row] =
      line.slice(0, item.pos.col) +
      item.letter +
      line.slice(item.pos.col + 1);
  }
  return rows;
};

const flyers = (wrong: Judgement['wrong'], toRack: boolean): FlyingLetter[] =>
  wrong.map((item, order) => ({
    id: item.id,
    letter: item.letter,
    from: item.pos,
    order,
    toRack,
  }));

const dealtLetters = (
  cells: readonly CellPos[],
  letters: readonly string[]
): DealtLetter[] =>
  cells.map((pos, order) => ({
    id: `ai-${cellKey(pos)}`,
    letter: letters[pos.row]?.[pos.col] ?? '',
    to: pos,
    order,
  }));

/**
 * Turns one end-turn response into a display-only timeline. The committed
 * game state stays authoritative; these frames simply replay the judging.
 */
export const buildJudgingFrames = ({
  response,
  before,
}: JudgingInput): JudgingFrame[] => {
  const human: Judgement = response.judgement ?? emptyJudgement;
  const ai: Judgement = response.opponentJudgement ?? emptyJudgement;
  const count = (part: Judgement): number =>
    part.correct.length + part.wrong.length + part.words.length;
  if (count(human) === 0 && count(ai) === 0) return [];

  const frames: JudgingFrame[] = [];
  const board = clearCells(
    before.letters,
    human.wrong.map((item) => item.pos)
  );
  const finalBoard = response.letters;
  const rackBefore = [...before.rack];
  const rackAfter = [...response.rack];
  const noGlow = new Set<string>();
  let humanScore = before.score;
  let aiScore = before.opponentScore;

  if (human.wrong.length > 0) {
    frames.push({
      durationMs: WRONG_GLOW_MS,
      side: 'player',
      letters: [...before.letters],
      rack: rackBefore,
      score: before.score,
      opponentScore: before.opponentScore,
      correct: noGlow,
      wrong: keys(human.wrong.map((item) => item.pos)),
      word: null,
      flying: [],
      dealing: [],
    });
    humanScore -= human.wrong.length;
    frames.push({
      durationMs: WRONG_MS,
      side: 'player',
      letters: board,
      rack: rackBefore,
      score: humanScore,
      opponentScore: before.opponentScore,
      correct: noGlow,
      wrong: noGlow,
      word: null,
      flying: flyers(human.wrong, true),
      dealing: [],
    });
  }
  if (human.correct.length > 0 || human.words.length > 0) {
    humanScore += human.correct.length;
    frames.push({
      durationMs: CORRECT_MS,
      side: 'player',
      letters: board,
      rack: rackAfter,
      score: human.words.length > 0 ? humanScore : response.score,
      opponentScore: before.opponentScore,
      correct: keys(human.correct),
      wrong: noGlow,
      word: null,
      flying: [],
      dealing: [],
    });
    for (const word of human.words) {
      humanScore += word.points;
      frames.push({
        durationMs: WORD_MS,
        side: 'player',
        letters: board,
        rack: rackAfter,
        score: humanScore,
        opponentScore: before.opponentScore,
        correct: keys(human.correct),
        wrong: noGlow,
        word: keys(word.cells),
        flying: [],
        dealing: [],
      });
    }
  }

  if (ai.wrong.length > 0) {
    frames.push({
      durationMs: WRONG_GLOW_MS,
      side: 'opponent',
      letters: withWrongLetters(board, ai.wrong),
      rack: rackAfter,
      score: response.score,
      opponentScore: before.opponentScore,
      correct: noGlow,
      wrong: keys(ai.wrong.map((item) => item.pos)),
      word: null,
      flying: [],
      dealing: [],
    });
    aiScore -= ai.wrong.length;
    frames.push({
      durationMs: WRONG_MS,
      side: 'opponent',
      letters: board,
      rack: rackAfter,
      score: response.score,
      opponentScore: aiScore,
      correct: noGlow,
      wrong: noGlow,
      word: null,
      flying: flyers(ai.wrong, false),
      dealing: [],
    });
  }
  if (ai.correct.length > 0) {
    frames.push({
      durationMs: DEAL_MS,
      side: 'opponent',
      letters: board,
      rack: rackAfter,
      score: response.score,
      opponentScore: aiScore,
      correct: noGlow,
      wrong: noGlow,
      word: null,
      flying: [],
      dealing: dealtLetters(ai.correct, finalBoard),
    });
  }
  if (ai.correct.length > 0 || ai.words.length > 0) {
    aiScore += ai.correct.length;
    frames.push({
      durationMs: CORRECT_MS,
      side: 'opponent',
      letters: finalBoard,
      rack: rackAfter,
      score: response.score,
      opponentScore: ai.words.length > 0 ? aiScore : response.opponent.score,
      correct: keys(ai.correct),
      wrong: noGlow,
      word: null,
      flying: [],
      dealing: [],
    });
    for (const word of ai.words) {
      aiScore += word.points;
      frames.push({
        durationMs: WORD_MS,
        side: 'opponent',
        letters: finalBoard,
        rack: rackAfter,
        score: response.score,
        opponentScore: aiScore,
        correct: keys(ai.correct),
        wrong: noGlow,
        word: keys(word.cells),
        flying: [],
        dealing: [],
      });
    }
  }
  return frames;
};

/** Advances through the frames of the latest turn, then goes idle. */
export const useJudging = (input: JudgingInput | null): JudgingFrame | null => {
  const frames = useMemo(
    () => (input === null ? [] : buildJudgingFrames(input)),
    [input]
  );
  const [cursor, setCursor] = useState<{
    input: JudgingInput | null;
    index: number;
  }>({ input: null, index: 0 });
  const index = cursor.input === input ? cursor.index : 0;
  const frame = frames[index] ?? null;

  useEffect(() => {
    if (input === null || frame === null) return;
    const id = setTimeout(() => {
      setCursor({ input, index: index + 1 });
    }, frame.durationMs);
    return () => clearTimeout(id);
  }, [frame, index, input]);

  return frame;
};
