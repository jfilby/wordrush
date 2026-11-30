import { randomUUID } from 'node:crypto';
import type { RedisClient } from '@devvit/web/server';

type LockStore = Pick<RedisClient, 'get' | 'set' | 'watch'>;

export const assertTokenLock = async (
  store: LockStore,
  key: string,
  token: string
): Promise<void> => {
  if ((await store.get(key)) !== token) {
    throw new Error('Lock ownership lost');
  }
};

/** Atomically acquires an expiring, token-owned Redis lock. */
export const acquireTokenLock = async (
  store: LockStore,
  key: string,
  ttlSeconds: number,
  now: number = Date.now()
): Promise<string | null> => {
  const token = randomUUID();
  const result = await store.set(key, token, {
    nx: true,
    expiration: new Date(now + ttlSeconds * 1000),
  });
  return result === 'OK' ? token : null;
};

/** Extends a lock only while this token still owns it. */
export const renewTokenLock = async (
  store: LockStore,
  key: string,
  token: string,
  ttlSeconds: number
): Promise<boolean> => {
  const tx = await store.watch(key);
  if ((await store.get(key)) !== token) {
    await tx.unwatch();
    return false;
  }
  await tx.multi();
  await tx.expire(key, ttlSeconds);
  return (await tx.exec()) !== null;
};

/** Releases only the lock still owned by this token. */
export const releaseTokenLock = async (
  store: LockStore,
  key: string,
  token: string
): Promise<void> => {
  const tx = await store.watch(key);
  if ((await store.get(key)) !== token) {
    await tx.unwatch();
    return;
  }
  await tx.multi();
  await tx.del(key);
  await tx.exec();
};
