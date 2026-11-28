import { describe, expect, it } from 'vitest';
import { createMemoryRedis } from './memoryRedis';

const NOW = Date.UTC(2026, 0, 1);

describe('in-memory Redis mock', () => {
  it('expires NX locks at their explicit deadline', async () => {
    const store = createMemoryRedis(NOW);
    const options = {
      nx: true,
      expiration: new Date(NOW + 1000),
    };

    await expect(store.set('lock', 'first', options)).resolves.toBe('OK');
    await expect(store.set('lock', 'second', options)).resolves.toBeNull();
    store.advance(1000);
    await expect(store.get('lock')).resolves.toBeUndefined();
    await expect(store.set('lock', 'second', options)).resolves.toBe('OK');
  });

  it('reads and writes multiple string keys', async () => {
    const store = createMemoryRedis(NOW);
    await store.mSet({ a: 'one', b: 'two' });

    await expect(store.mGet(['a', 'missing', 'b'])).resolves.toEqual([
      'one',
      null,
      'two',
    ]);
    await expect(store.del('a', 'b', 'missing')).resolves.toBe(2);
    await expect(store.mGet(['a', 'b'])).resolves.toEqual([null, null]);
  });

  it('ranges set members by score and then member', async () => {
    const store = createMemoryRedis(NOW);
    await store.zAdd(
      'words',
      { member: 'B', score: 1 },
      { member: 'C', score: 0 },
      { member: 'A', score: 1 }
    );

    await expect(store.zRange('words', 0, -1, { by: 'rank' })).resolves.toEqual(
      [
        { member: 'C', score: 0 },
        { member: 'A', score: 1 },
        { member: 'B', score: 1 },
      ]
    );
    await expect(store.zRem('words', ['A', 'missing'])).resolves.toBe(1);
    await expect(store.zCard('words')).resolves.toBe(2);
  });

  it('applies successful transactions atomically', async () => {
    const store = createMemoryRedis(NOW);
    const tx = await store.watch('manifest', 'answers');
    await tx.multi();
    await tx.mSet({ manifest: 'ready' });
    await tx.zAdd('answers', { member: 'CAT', score: 0 });

    await expect(store.get('manifest')).resolves.toBeUndefined();
    await expect(store.zCard('answers')).resolves.toBe(0);
    await expect(tx.exec()).resolves.toBeDefined();
    await expect(store.get('manifest')).resolves.toBe('ready');
    await expect(store.zCard('answers')).resolves.toBe(1);
  });

  it('aborts queued writes when a watched key changes', async () => {
    const store = createMemoryRedis(NOW);
    const tx = await store.watch('manifest', 'answers');
    await tx.multi();
    await tx.set('manifest', 'transaction');
    await tx.zAdd('answers', { member: 'CAT', score: 0 });
    await store.set('manifest', 'external');

    await expect(tx.exec()).resolves.toBeNull();
    await expect(store.get('manifest')).resolves.toBe('external');
    await expect(store.zCard('answers')).resolves.toBe(0);
  });
});
