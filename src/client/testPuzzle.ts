import type { PuzzleSpec } from '../shared/crossword';

export const testPuzzleSpec: PuzzleSpec = {
  id: 'small-talk',
  title: 'Small Talk',
  author: 'WordRush',
  difficulty: 'easy',
  rows: ['CAT###', 'ARE###', 'TEA###', '###SUN', '###USE', '###NEW'],
  clues: {
    across: {
      1: 'Feline',
      4: 'Exist',
      5: 'Brewed drink',
      6: 'Star we orbit',
      9: 'Put to work',
      10: 'Not old',
    },
    down: {
      1: 'Feline',
      2: 'Exist',
      3: 'Brewed drink',
      6: 'Star we orbit',
      7: 'Put to work',
      8: 'Not old',
    },
  },
};
