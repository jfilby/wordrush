import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => {
  const submissions: {
    title: string;
    postData: Record<string, unknown>;
  }[] = [];
  const claims = new Map<string, string>();

  const redis = {
    hSetNX: async (_key: string, field: string, value: string) => {
      if (claims.has(field)) return 0;
      claims.set(field, value);
      return 1;
    },
  };

  const reddit = {
    submitCustomPost: async (options: {
      title: string;
      postData: Record<string, unknown>;
    }) => {
      submissions.push(options);
      return { id: `t3_${submissions.length}` };
    },
  };

  return { submissions, claims, redis, reddit };
});

vi.mock('@devvit/web/server', () => ({
  redis: mock.redis,
  reddit: mock.reddit,
}));

import { createPost } from './post';

/** Feeds scripted picks so a collision and its retry are reproducible. */
const sequence = (values: number[]): (() => number) => {
  let index = 0;
  return () => {
    const value = values[index] ?? 0;
    index += 1;
    return value;
  };
};

describe('createPost', () => {
  beforeEach(() => {
    mock.submissions.length = 0;
    mock.claims.clear();
  });

  it('gives each post a unique character name in its title', async () => {
    // The second post picks the first name again and must retry.
    const random = sequence([0, 0, 0, 0, 0.5, 0.5]);

    const first = await createPost(random);
    const second = await createPost(random);

    expect(first.id).toBe('t3_1');
    expect(second.id).toBe('t3_2');

    const titles = mock.submissions.map((post) => post.title);
    expect(titles[0]).toMatch(/^Reddword — The [A-Za-z]+ [A-Za-z]+$/);
    expect(titles[1]).toMatch(/^Reddword — The [A-Za-z]+ [A-Za-z]+$/);
    expect(titles[0]).not.toBe(titles[1]);

    mock.submissions.forEach((post, index) => {
      expect(post.postData).toEqual({
        name: titles[index]?.replace('Reddword — ', ''),
      });
    });
    expect(mock.claims.size).toBe(2);
  });

  it('fails loudly when every name has already been claimed', async () => {
    const original = mock.redis.hSetNX;
    mock.redis.hSetNX = async () => 0;

    try {
      await expect(createPost(sequence([0, 0]))).rejects.toThrow(
        'Could not claim a unique game name'
      );
      expect(mock.submissions).toHaveLength(0);
    } finally {
      mock.redis.hSetNX = original;
    }
  });
});
