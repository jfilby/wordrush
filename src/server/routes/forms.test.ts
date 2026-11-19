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
      return { id: 't3_new' };
    },
  };

  const context = {
    subredditName: 'playwordrush',
    postId: undefined,
    postData: undefined,
    userId: undefined,
    username: undefined,
    loid: undefined,
  };

  return { submissions, claims, redis, reddit, context };
});

vi.mock('@devvit/web/server', () => ({
  redis: mock.redis,
  reddit: mock.reddit,
  context: mock.context,
}));

import { forms } from './forms';
import { menu } from './menu';

const submit = async (body: Record<string, unknown>) => {
  const response = await forms.request('/post-create-submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  return await response.json();
};

describe('create post form', () => {
  beforeEach(() => {
    mock.submissions.length = 0;
    mock.claims.clear();
  });

  it('offers a name field and a difficulty select', async () => {
    const response = await menu.request('/post-create', { method: 'POST' });
    expect(response.status).toBe(200);
    const body = await response.json();
    const fields = body.showForm.form.fields;

    expect(fields.map((field: { name: string }) => field.name)).toEqual([
      'name',
      'difficulty',
    ]);
    expect(fields[1].options).toEqual([
      { label: 'Easy', value: 'easy' },
      { label: 'Medium', value: 'medium' },
      { label: 'Hard', value: 'hard' },
    ]);
  });

  it('creates a post with the chosen name and difficulty', async () => {
    const result = await submit({
      name: 'My Game',
      difficulty: ['hard'],
    });

    expect(mock.submissions[0]?.title).toBe('WordRush — My Game (Hard)');
    expect(mock.submissions[0]?.postData).toEqual({
      name: 'My Game',
      difficulty: 'hard',
    });
    expect(result.navigateTo).toBe(
      'https://reddit.com/r/playwordrush/comments/t3_new'
    );
  });

  it('generates a name and defaults to easy when left blank', async () => {
    await submit({ name: '', difficulty: ['nonsense'] });

    expect(mock.submissions[0]?.title).toMatch(
      /^WordRush — The [A-Za-z]+ [A-Za-z]+ \(Easy\)$/
    );
    expect(mock.submissions[0]?.postData).toMatchObject({
      difficulty: 'easy',
    });
  });
});
