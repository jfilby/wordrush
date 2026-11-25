import type { PuzzleSpec } from '../shared/crossword';

export const testPuzzleSpec: PuzzleSpec = {
  id: 'small-talk',
  title: 'Small Talk',
  author: 'WordRush',
  difficulty: 'easy',
  rows: ['#BAD##', 'MONEY#', 'EAGLE#', 'TREAT#', '#DRY##', '####ON'],
  clues: {
    across: {
      1: 'Not good',
      4: 'What wallets hold',
      6: 'Bird on the U.S. seal',
      7: 'Give someone a snack, say',
      8: 'Like a desert',
      9: 'Switched on',
    },
    down: {
      1: 'Plank, or a committee',
      2: 'Make someone mad',
      3: 'Push back the start time',
      4: 'Was introduced to',
      5: 'So far',
    },
  },
};
