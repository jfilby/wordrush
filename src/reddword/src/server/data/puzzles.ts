import type { PuzzleSpec } from '../../shared/crossword';

/**
 * Hand-picked 5x5 grids. Every answer is a common, cluable word.
 * Build-time validation in `core/puzzles.ts` rejects numbering mistakes.
 */
export const PUZZLES: readonly PuzzleSpec[] = [
  {
    id: 'small-talk',
    title: 'Small Talk',
    author: 'Reddword',
    rows: ['#BAD#', 'MONEY', 'EAGLE', 'TREAT', '#DRY#'],
    clues: {
      across: {
        1: 'Not good',
        4: 'What wallets hold',
        6: 'Bird on the U.S. seal',
        7: 'Give someone a snack, say',
        8: 'Like a desert',
      },
      down: {
        1: 'Plank, or a committee',
        2: 'Make someone mad',
        3: 'Push back the start time',
        4: 'Was introduced to',
        5: 'So far',
      },
    },
  },
  {
    id: 'pearl-dive',
    title: 'Pearl Dive',
    author: 'Reddword',
    rows: ['#MET#', 'PEARL', 'ARGUE', 'YIELD', '#TRY#'],
    clues: {
      across: {
        1: 'Bumped into',
        4: 'Gem from an oyster',
        6: 'Disagree loudly',
        7: 'Give way',
        8: 'Give it a shot',
      },
      down: {
        1: 'Deserve',
        2: 'Keen',
        3: 'Honestly',
        4: 'Settle a bill',
        5: 'Guided',
      },
    },
  },
  {
    id: 'eye-contact',
    title: 'Eye Contact',
    author: 'Reddword',
    rows: ['#EYE#', 'CLOSE', 'ABUSE', 'TOTAL', '#WHY#'],
    clues: {
      across: {
        1: 'It sees',
        4: 'Nearby, or shut',
        6: 'Mistreat',
        7: 'Whole',
        8: 'Question word',
      },
      down: {
        1: 'Arm joint',
        2: 'Young people',
        3: 'Short piece of writing',
        4: 'Pet that purrs',
        5: 'Snakelike fish',
      },
    },
  },
  {
    id: 'final-ten',
    title: 'Final Ten',
    author: 'Reddword',
    rows: ['#PUT#', 'FINAL', 'ALIKE', 'NOTED', '#TEN#'],
    clues: {
      across: {
        1: 'Place',
        4: 'Last',
        6: 'Similar',
        7: 'Seen or famous',
        8: 'Half of twenty',
      },
      down: {
        1: 'Person flying a plane',
        2: 'Join together',
        3: 'Already claimed',
        4: 'Admirer',
        5: 'Guided',
      },
    },
  },
];
