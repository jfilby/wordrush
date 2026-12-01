import { describe, expect, it } from 'vitest';
import { postDifficulty } from './difficulty';

describe('postDifficulty', () => {
  it('reads the difficulty stored on a post', () => {
    expect(postDifficulty({ difficulty: 'medium' })).toBe('medium');
    expect(postDifficulty({ difficulty: 'hard' })).toBe('hard');
    expect(postDifficulty({ difficulty: 'nonsense' })).toBe('easy');
    expect(postDifficulty(undefined)).toBe('easy');
  });
});
